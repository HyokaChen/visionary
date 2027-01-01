using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Visionary.Server;
using Visionary.Server.Background;
using Visionary.Server.Collaboration;
using Visionary.Server.EnterpriseDirectory;
using Visionary.Server.Documents;
using Visionary.Server.Dtos;
using Visionary.Server.Persistence;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = 100L * 1024 * 1024;
});
builder.Services.Configure<FormOptions>(options =>
{
    options.MultipartBodyLengthLimit = 100L * 1024 * 1024;
});

var serverProjectDirectory = ServerPaths.FindServerProjectDirectory(
    builder.Environment.ContentRootPath
);
var databasePath = builder.Configuration["Database:Path"] is { Length: > 0 } configuredDatabase
    ? Path.GetFullPath(configuredDatabase)
    : Path.Combine(serverProjectDirectory, "App_Data", "visionary.db");
var outputSeedDirectory = Path.Combine(AppContext.BaseDirectory, "Seeds");
var defaultSeedDirectory = Directory.Exists(outputSeedDirectory)
    ? outputSeedDirectory
    : Path.Combine(serverProjectDirectory, "Seeds");
var seedDirectory = builder.Configuration["Seeds:Directory"] is { Length: > 0 } configuredSeeds
    ? Path.GetFullPath(configuredSeeds)
    : defaultSeedDirectory;

var dataDirectory = Path.GetDirectoryName(databasePath);
if (!string.IsNullOrEmpty(dataDirectory))
{
    Directory.CreateDirectory(dataDirectory);
}
var mediaDirectory = Path.Combine(serverProjectDirectory, "App_Data", "media");
Directory.CreateDirectory(mediaDirectory);

var configuredDirectoryPath = builder.Configuration["Directory:Path"];
var directoryPath = string.IsNullOrWhiteSpace(configuredDirectoryPath)
    ? Path.Combine(dataDirectory ?? serverProjectDirectory, "directory.json")
    : Path.GetFullPath(configuredDirectoryPath);
var configuredDirectorySource = builder.Configuration["Directory:SourcePath"];
var directorySourcePath = string.IsNullOrWhiteSpace(configuredDirectorySource)
    ? null
    : Path.GetFullPath(configuredDirectorySource, serverProjectDirectory);
var directoryOptions = new EnterpriseDirectoryOptions(
    directoryPath,
    directorySourcePath,
    builder.Configuration["Directory:SourceUrl"],
    builder.Configuration["Directory:SourceToken"],
    builder.Configuration["Directory:SyncToken"],
    builder.Configuration.GetValue("Directory:SyncMinutes", 0)
);

builder.Services.AddSingleton(new ServerOptions(databasePath, seedDirectory));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddDbContextFactory<VisionaryDbContext>(options =>
    options.UseSqlite($"Data Source={databasePath};Default Timeout=30")
);
builder.Services.AddSingleton<SeedCatalog>();
builder.Services.AddSingleton<DocumentStore>();
builder.Services.AddSingleton<DocumentService>();
builder.Services.AddSingleton<DocumentRoomRegistry>();
builder.Services.AddSingleton<EphemeralRoomRegistry>();
builder.Services.AddHttpClient();
builder.Services.AddSingleton(directoryOptions);
builder.Services.AddSingleton<EnterpriseDirectoryStore>();
builder.Services.AddHostedService<CheckpointBackgroundService>();
builder.Services.AddHostedService<EnterpriseDirectorySyncService>();
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.KebabCaseLower;
});

var app = builder.Build();

await using (var scope = app.Services.CreateAsyncScope())
{
    var factory = scope.ServiceProvider.GetRequiredService<IDbContextFactory<VisionaryDbContext>>();
    await using var database = await factory.CreateDbContextAsync();
    await database.Database.MigrateAsync();
    await database.Database.ExecuteSqlRawAsync("PRAGMA journal_mode=WAL;");
}

app.UseWebSockets(
    new WebSocketOptions
    {
        KeepAliveInterval = TimeSpan.FromSeconds(20),
        KeepAliveTimeout = TimeSpan.FromSeconds(40),
    }
);

app.MapGet("/api/documents", async (DocumentStore store, CancellationToken cancellationToken) =>
    Results.Ok(await store.ListAsync(cancellationToken))
);

app.MapPost(
    "/api/documents",
    async (
        CreateDocumentRequest request,
        DocumentService documents,
        CancellationToken cancellationToken
    ) =>
    {
        if (request.Kind is not { } kind || !DocumentKinds.IsValid(kind))
        {
            return Results.BadRequest(
                new { error = "kind must be one of: document, database, presentation" }
            );
        }

        try
        {
            var document = await documents.CreateAsync(kind, request.Title, cancellationToken);
            return Results.Created($"/api/documents/{document.Id}", document);
        }
        catch (Exception exception)
            when (exception is FileNotFoundException or InvalidOperationException)
        {
            return Results.Problem(
                title: "Document creation failed",
                detail: exception.Message,
                statusCode: StatusCodes.Status500InternalServerError
            );
        }
    }
);

app.MapGet(
    "/api/documents/{id}",
    async (string id, DocumentStore store, CancellationToken cancellationToken) =>
    {
        var document = await store.GetSummaryAsync(id, cancellationToken);
        return document is null ? Results.NotFound() : Results.Ok(document);
    }
);

app.MapGet(
    "/api/directory",
    async (EnterpriseDirectoryStore directory, CancellationToken cancellationToken) =>
        Results.Ok(await directory.GetAsync(cancellationToken))
);

app.MapGet(
    "/api/directory/users",
    async (
        string? q,
        int? limit,
        EnterpriseDirectoryStore directory,
        CancellationToken cancellationToken
    ) => Results.Ok(await directory.SearchAsync(q, limit ?? 50, cancellationToken))
);

app.MapPost(
    "/api/directory/sync",
    async (
        HttpRequest request,
        EnterpriseDirectoryStore directory,
        CancellationToken cancellationToken
    ) =>
    {
        if (
            !string.IsNullOrEmpty(directoryOptions.SyncToken)
            && !string.Equals(
                request.Headers["X-Directory-Token"].ToString(),
                directoryOptions.SyncToken,
                StringComparison.Ordinal
            )
        )
        {
            return Results.Unauthorized();
        }

        try
        {
            return Results.Ok(await directory.SyncAsync(cancellationToken));
        }
        catch (Exception exception)
            when (exception is InvalidOperationException or IOException or JsonException)
        {
            return Results.Conflict(new { error = exception.Message });
        }
        catch (HttpRequestException exception)
        {
            return Results.Problem(
                detail: exception.Message,
                statusCode: StatusCodes.Status502BadGateway
            );
        }
    }
);

app.MapPost("/api/media", async (HttpRequest request, CancellationToken cancellationToken) =>
{
    if (!request.HasFormContentType)
    {
        return Results.BadRequest(new { error = "multipart/form-data is required" });
    }
    var form = await request.ReadFormAsync(cancellationToken);
    var file = form.Files.GetFile("file");
    if (file is null || file.Length == 0)
    {
        return Results.BadRequest(new { error = "file is required" });
    }
    const long maxBytes = 100L * 1024 * 1024;
    if (file.Length > maxBytes)
    {
        return Results.BadRequest(new { error = "file exceeds the 100 MB limit" });
    }
    var originalName = Path.GetFileName(file.FileName);
    var extension = Path.GetExtension(originalName).ToLowerInvariant();
    if (
        extension
        is not (
            ".mp4"
            or ".webm"
            or ".ogv"
            or ".ogg"
            or ".mov"
            or ".m4v"
            or ".mp3"
            or ".wav"
            or ".m4a"
            or ".aac"
            or ".oga"
            or ".png"
            or ".jpg"
            or ".jpeg"
            or ".webp"
            or ".gif"
            or ".avif"
        )
    )
    {
        return Results.BadRequest(new { error = "unsupported media extension" });
    }
    var contentType = extension switch
    {
        ".mp4" or ".m4v" => "video/mp4",
        ".webm" => "video/webm",
        ".ogv" or ".ogg" => "video/ogg",
        ".mov" => "video/quicktime",
        ".mp3" => "audio/mpeg",
        ".wav" => "audio/wav",
        ".m4a" => "audio/mp4",
        ".aac" => "audio/aac",
        ".oga" => "audio/ogg",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".webp" => "image/webp",
        ".gif" => "image/gif",
        ".avif" => "image/avif",
        _ => "application/octet-stream",
    };
    var storedName = $"{Guid.NewGuid():N}{extension}";
    var destination = Path.Combine(mediaDirectory, storedName);
    await using (var output = File.Create(destination))
    {
        await file.CopyToAsync(output, cancellationToken);
    }
    return Results.Ok(
        new
        {
            url = $"/api/media/{storedName}",
            name = originalName,
            contentType,
            size = file.Length,
        }
    );
});

app.MapGet("/api/media/{fileName}", (string fileName) =>
{
    if (Path.GetFileName(fileName) != fileName)
    {
        return Results.BadRequest();
    }
    var path = Path.Combine(mediaDirectory, fileName);
    if (!File.Exists(path))
    {
        return Results.NotFound();
    }
    var contentType = Path.GetExtension(fileName).ToLowerInvariant() switch
    {
        ".mp4" or ".m4v" => "video/mp4",
        ".webm" => "video/webm",
        ".ogv" or ".ogg" => "video/ogg",
        ".mov" => "video/quicktime",
        ".mp3" => "audio/mpeg",
        ".wav" => "audio/wav",
        ".m4a" => "audio/mp4",
        ".aac" => "audio/aac",
        ".oga" => "audio/ogg",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".webp" => "image/webp",
        ".gif" => "image/gif",
        ".avif" => "image/avif",
        _ => "application/octet-stream",
    };
    return Results.File(path, contentType, enableRangeProcessing: true);
});

app.MapGet(
    "/ws",
    async (
        HttpContext context,
        DocumentRoomRegistry documentRooms,
        EphemeralRoomRegistry ephemeralRooms,
        ILoggerFactory loggerFactory
    ) =>
    {
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        // Allowed browser origins. Non-browser clients (the official Node client and
        // integration tests) do not send Origin and are accepted as trusted peers.
        var origin = context.Request.Headers.Origin.ToString();
        if (
            !string.IsNullOrEmpty(origin)
            && !string.Equals(origin, "http://localhost:5173", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(origin, "http://127.0.0.1:5173", StringComparison.OrdinalIgnoreCase)
        )
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            return;
        }

        using var socket = await context.WebSockets.AcceptWebSocketAsync();
        await using var connection = new ClientConnection(
            socket,
            loggerFactory.CreateLogger<ClientConnection>()
        );
        var session = new CollaborationSession(
            connection,
            documentRooms,
            ephemeralRooms,
            loggerFactory.CreateLogger<CollaborationSession>()
        );
        await session.RunAsync(context.RequestAborted);
    }
);

app.Run();

public partial class Program { }
