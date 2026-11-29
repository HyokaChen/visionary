using LoroCs;
using LoroCs.Extensions;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Visionary.Server;
using Visionary.Server.Collaboration;
using Visionary.Server.Documents;
using Visionary.Server.Persistence;

namespace Visionary.Server.Tests;

public sealed class SeedImportTests
{
    [Theory]
    [InlineData("document", "Untitled")]
    [InlineData("database", "Untitled database")]
    [InlineData("presentation", "Untitled presentation")]
    public void SeedImportsWithExpectedMetadataAndTitle(string kind, string expectedTitle)
    {
        var seed = File.ReadAllBytes(SeedPath(kind));

        using var document = new LoroDoc();
        var status = document.Import(seed);

        Assert.True(status.Pending is null || status.Pending.Count == 0);
        using var meta = document.GetMap("meta".ToLoroContainerIdLike());
        var values = Assert.IsType<LoroValue.Map>(meta.GetValue());
        var schemaVersion = Assert.IsType<LoroValue.I64>(values.Value["schemaVersion"]);
        Assert.Equal(1, schemaVersion.Value);
        var metaKind = Assert.IsType<LoroValue.String>(values.Value["kind"]);
        Assert.Equal(kind, metaKind.Value);

        using var title = document.GetText("title".ToLoroContainerIdLike());
        Assert.Equal(expectedTitle, title.ToString());
        Assert.NotEmpty(document.ExportSnapshot());

        switch (kind)
        {
            case "document":
            {
                using var blocks = document.GetTree("blocks".ToLoroContainerIdLike());
                Assert.Single(blocks.Roots());
                break;
            }

            case "database":
            {
                using var databases = document.GetMap("databases".ToLoroContainerIdLike());
                using var mainValue = databases.Get("main");
                Assert.NotNull(mainValue);
                using var main = Assert.IsType<LoroMap>(mainValue.AsLoroMap());
                using var fieldsValue = main.Get("fields");
                Assert.NotNull(fieldsValue);
                using var fields = Assert.IsType<LoroMovableList>(fieldsValue.AsLoroMovableList());
                using var viewsValue = main.Get("views");
                Assert.NotNull(viewsValue);
                using var views = Assert.IsType<LoroMovableList>(viewsValue.AsLoroMovableList());
                using var rowsValue = main.Get("rows");
                Assert.NotNull(rowsValue);
                using var rows = Assert.IsType<LoroMovableList>(rowsValue.AsLoroMovableList());
                Assert.Equal(2u, fields.Len());
                Assert.Equal(1u, views.Len());
                Assert.Equal(0u, rows.Len());
                break;
            }

            case "presentation":
            {
                using var presentation = document.GetMap("presentation".ToLoroContainerIdLike());
                using var slidesValue = presentation.Get("slides");
                Assert.NotNull(slidesValue);
                using var slides = Assert.IsType<LoroMovableList>(slidesValue.AsLoroMovableList());
                Assert.Equal(1u, slides.Len());
                break;
            }
        }
    }

    [Fact]
    public void SeedSnapshotCanBeReimportedAndRetitled()
    {
        using var source = new LoroDoc();
        source.Import(File.ReadAllBytes(SeedPath("document")));
        using var title = source.GetText("title".ToLoroContainerIdLike());
        title.SpliceUtf16(0, title.LenUtf16(), "Renamed");
        source.Commit();

        var snapshot = source.ExportSnapshot();
        using var copy = new LoroDoc();
        copy.Import(snapshot);

        using var copyTitle = copy.GetText("title".ToLoroContainerIdLike());
        Assert.Equal("Renamed", copyTitle.ToString());
        Assert.Empty(copy.ExportPendingUpdates() ?? []);
    }

    private static string SeedPath(string kind) =>
        Path.Combine(
            ServerPaths.FindServerProjectDirectory(AppContext.BaseDirectory),
            "Seeds",
            $"{kind}.loro"
        );
}

public sealed class DocumentServiceTests
{
    [Fact]
    public async Task CreatesAllThreeKindsWithSeedContentAndKebabFriendlyValues()
    {
        await using var database = new TemporaryDatabase();
        var factory = new TestDbContextFactory(await database.CreateOptionsAsync());
        var seeds = new SeedCatalog(
            new ServerOptions(database.DatabasePath, database.SeedDirectory)
        );
        var store = new DocumentStore(factory);
        var times = new ManualTimeProvider(
            DateTimeOffset.Parse("2026-11-01T10:00:00Z"),
            DateTimeOffset.Parse("2026-11-01T10:01:00Z"),
            DateTimeOffset.Parse("2026-11-01T10:02:00Z")
        );
        var service = new DocumentService(
            store,
            seeds,
            times,
            NullLogger<DocumentService>.Instance
        );

        var document = await service.CreateAsync("document", "My document", CancellationToken.None);
        var data = await service.CreateAsync("database", "My database", CancellationToken.None);
        var presentation = await service.CreateAsync("presentation", null, CancellationToken.None);

        Assert.Equal("My document", document.Title);
        Assert.Equal("database", data.Kind);
        Assert.Equal("Untitled presentation", presentation.Title);

        var list = await store.ListAsync(CancellationToken.None);
        Assert.Equal(
            new[] { presentation.Id, data.Id, document.Id },
            list.Select(item => item.Id).ToArray()
        );

        foreach (var item in new[] { document, data, presentation })
        {
            var state = await store.LoadRoomStateAsync(item.Id, CancellationToken.None);
            Assert.NotNull(state);
            using var doc = new LoroDoc();
            doc.Import(state.Snapshot);
            using var meta = doc.GetMap("meta".ToLoroContainerIdLike());
            var values = Assert.IsType<LoroValue.Map>(meta.GetValue());
            Assert.Equal(item.Kind, Assert.IsType<LoroValue.String>(values.Value["kind"]).Value);
            using var title = doc.GetText("title".ToLoroContainerIdLike());
            Assert.Equal(item.Title, title.ToString());
        }
    }

    [Fact]
    public async Task ListIsSortedByUpdatedAtDescending()
    {
        await using var database = new TemporaryDatabase();
        var factory = new TestDbContextFactory(await database.CreateOptionsAsync());
        var seeds = new SeedCatalog(
            new ServerOptions(database.DatabasePath, database.SeedDirectory)
        );
        var store = new DocumentStore(factory);
        var times = new ManualTimeProvider(
            DateTimeOffset.Parse("2026-11-01T08:00:00Z"),
            DateTimeOffset.Parse("2026-11-01T09:00:00Z")
        );
        var service = new DocumentService(
            store,
            seeds,
            times,
            NullLogger<DocumentService>.Instance
        );

        var older = await service.CreateAsync("document", "Older", CancellationToken.None);
        var newer = await service.CreateAsync("document", "Newer", CancellationToken.None);

        var list = await store.ListAsync(CancellationToken.None);
        Assert.Equal(new[] { newer.Id, older.Id }, list.Select(item => item.Id).ToArray());
    }

    [Fact]
    public async Task RoomRegistryReturnsOneRoomPerDocumentUnderConcurrency()
    {
        await using var database = new TemporaryDatabase();
        var factory = new TestDbContextFactory(await database.CreateOptionsAsync());
        var seeds = new SeedCatalog(
            new ServerOptions(database.DatabasePath, database.SeedDirectory)
        );
        var store = new DocumentStore(factory);
        var service = new DocumentService(
            store,
            seeds,
            TimeProvider.System,
            NullLogger<DocumentService>.Instance
        );
        var created = await service.CreateAsync(
            "presentation",
            "Concurrent",
            CancellationToken.None
        );

        await using var registry = new DocumentRoomRegistry(
            store,
            TimeProvider.System,
            NullLoggerFactory.Instance
        );

        var rooms = await Task.WhenAll(
            Enumerable
                .Range(0, 24)
                .Select(_ => registry.GetAsync(created.Id, CancellationToken.None))
        );

        Assert.All(rooms, room => Assert.Same(rooms[0], room));
        Assert.Equal(created.Id, rooms[0].DocumentId);
    }
}

internal sealed class TestDbContextFactory(DbContextOptions<VisionaryDbContext> options)
    : IDbContextFactory<VisionaryDbContext>
{
    public VisionaryDbContext CreateDbContext() => new(options);

    public Task<VisionaryDbContext> CreateDbContextAsync(
        CancellationToken cancellationToken = default
    ) => Task.FromResult(CreateDbContext());
}

internal sealed class ManualTimeProvider(params DateTimeOffset[] values) : TimeProvider
{
    private int _index;

    public override DateTimeOffset GetUtcNow()
    {
        var index = Math.Min(Interlocked.Increment(ref _index) - 1, values.Length - 1);
        return values[index];
    }
}

internal sealed class TemporaryDatabase : IAsyncDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "visionary-server-tests",
        Guid.NewGuid().ToString("N")
    );

    public string DatabasePath => Path.Combine(_root, "visionary.db");

    public string SeedDirectory =>
        Path.Combine(ServerPaths.FindServerProjectDirectory(AppContext.BaseDirectory), "Seeds");

    public async Task<DbContextOptions<VisionaryDbContext>> CreateOptionsAsync()
    {
        Directory.CreateDirectory(_root);
        var options = new DbContextOptionsBuilder<VisionaryDbContext>()
            .UseSqlite($"Data Source={DatabasePath}")
            .Options;
        await using var database = new VisionaryDbContext(options);
        await database.Database.MigrateAsync();
        return options;
    }

    public ValueTask DisposeAsync()
    {
        SqliteConnection.ClearAllPools();
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException) { }

        return ValueTask.CompletedTask;
    }
}
