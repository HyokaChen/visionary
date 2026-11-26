using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Visionary.Server;
using Visionary.Server.Background;
using Visionary.Server.Collaboration;
using Visionary.Server.Documents;
using Visionary.Server.Dtos;
using Visionary.Server.Persistence;

var builder = WebApplication.CreateBuilder(args);

var serverProjectDirectory = ServerPaths.FindServerProjectDirectory(builder.Environment.ContentRootPath);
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

builder.Services.AddSingleton(new ServerOptions(databasePath, seedDirectory));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddDbContextFactory<VisionaryDbContext>(options =>
    options.UseSqlite($"Data Source={databasePath};Default Timeout=30"));
builder.Services.AddSingleton<SeedCatalog>();
builder.Services.AddSingleton<DocumentStore>();
builder.Services.AddSingleton<DocumentService>();
builder.Services.AddSingleton<DocumentRoomRegistry>();
builder.Services.AddSingleton<EphemeralRoomRegistry>();
builder.Services.AddHostedService<CheckpointBackgroundService>();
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

app.UseWebSockets(new WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(20),
    KeepAliveTimeout = TimeSpan.FromSeconds(40),
});

app.MapGet("/api/documents", async (DocumentStore store, CancellationToken cancellationToken) =>
    Results.Ok(await store.ListAsync(cancellationToken)));

app.MapPost("/api/documents", async (
    CreateDocumentRequest request,
    DocumentService documents,
    CancellationToken cancellationToken) =>
{
    if (request.Kind is not { } kind || !DocumentKinds.IsValid(kind))
    {
        return Results.BadRequest(new
        {
            error = "kind must be one of: document, database, presentation",
        });
    }

    try
    {
        var document = await documents.CreateAsync(kind, request.Title, cancellationToken);
        return Results.Created($"/api/documents/{document.Id}", document);
    }
    catch (Exception exception) when (exception is FileNotFoundException or InvalidOperationException)
    {
        return Results.Problem(
            title: "Document creation failed",
            detail: exception.Message,
            statusCode: StatusCodes.Status500InternalServerError);
    }
});

app.MapGet("/api/documents/{id}", async (
    string id,
    DocumentStore store,
    CancellationToken cancellationToken) =>
{
    var document = await store.GetSummaryAsync(id, cancellationToken);
    return document is null ? Results.NotFound() : Results.Ok(document);
});

app.MapGet("/ws", async (
    HttpContext context,
    DocumentRoomRegistry documentRooms,
    EphemeralRoomRegistry ephemeralRooms,
    ILoggerFactory loggerFactory) =>
{
    if (!context.WebSockets.IsWebSocketRequest)
    {
        context.Response.StatusCode = StatusCodes.Status400BadRequest;
        return;
    }

    // Allowed browser origins. Non-browser clients (the official Node client and
    // integration tests) do not send Origin and are accepted as trusted peers.
    var origin = context.Request.Headers.Origin.ToString();
    if (!string.IsNullOrEmpty(origin) &&
        !string.Equals(origin, "http://localhost:5173", StringComparison.OrdinalIgnoreCase) &&
        !string.Equals(origin, "http://127.0.0.1:5173", StringComparison.OrdinalIgnoreCase))
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return;
    }

    using var socket = await context.WebSockets.AcceptWebSocketAsync();
    await using var connection = new ClientConnection(
        socket,
        loggerFactory.CreateLogger<ClientConnection>());
    var session = new CollaborationSession(
        connection,
        documentRooms,
        ephemeralRooms,
        loggerFactory.CreateLogger<CollaborationSession>());
    await session.RunAsync(context.RequestAborted);
});

app.Run();

public partial class Program
{
}
