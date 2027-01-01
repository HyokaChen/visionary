using Microsoft.Extensions.Logging.Abstractions;
using Visionary.Server.EnterpriseDirectory;

namespace Visionary.Server.Tests;

public sealed class EnterpriseDirectoryTests
{
    private sealed class EmptyHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private static EnterpriseDirectoryStore CreateStore(string dataPath, string sourcePath) =>
        new(
            new EnterpriseDirectoryOptions(dataPath, sourcePath, null, null, null, 0),
            new EmptyHttpClientFactory(),
            TimeProvider.System,
            NullLogger<EnterpriseDirectoryStore>.Instance
        );

    [Fact]
    public async Task SyncPersistsAndSearchesNormalizedDirectory()
    {
        var root = Path.Combine(Path.GetTempPath(), $"visionary-directory-{Guid.NewGuid():N}");
        Directory.CreateDirectory(root);
        try
        {
            var source = Path.Combine(root, "source.json");
            await File.WriteAllTextAsync(
                source,
                """
                {
                  "departments": [
                    { "id": "engineering", "name": "Engineering" },
                    { "id": "design", "name": "Design", "parentId": "engineering" }
                  ],
                  "users": [
                    { "id": "u-ada", "name": "Ada Lovelace", "email": "ada@example.com", "departmentIds": ["design", "missing"] },
                    { "id": "u-grace", "name": "Grace Hopper", "departmentIds": ["engineering"] }
                  ]
                }
                """
            );
            var data = Path.Combine(root, "directory.json");
            var store = CreateStore(data, source);

            var result = await store.SyncAsync(CancellationToken.None);

            Assert.Equal(2, result.UserCount);
            Assert.Equal(2, result.DepartmentCount);
            Assert.True(File.Exists(data));

            var reloaded = CreateStore(data, source);
            var search = await reloaded.SearchAsync("ada", 10, CancellationToken.None);
            var ada = Assert.Single(search.Users);
            Assert.Equal("u-ada", ada.Id);
            Assert.Equal("Ada Lovelace", ada.Name);
            Assert.Equal("ada@example.com", ada.Email);
            Assert.Equal(["design"], ada.DepartmentIds);
            Assert.NotEmpty(search.SyncedAt);
            Assert.Equal(2, search.Departments.Count);
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }

    [Fact]
    public async Task SyncRejectsUnknownDepartmentParents()
    {
        var root = Path.Combine(Path.GetTempPath(), $"visionary-directory-{Guid.NewGuid():N}");
        Directory.CreateDirectory(root);
        try
        {
            var source = Path.Combine(root, "source.json");
            await File.WriteAllTextAsync(
                source,
                """
                {
                  "departments": [{ "id": "design", "name": "Design", "parentId": "missing" }],
                  "users": []
                }
                """
            );
            var store = CreateStore(Path.Combine(root, "directory.json"), source);

            var error = await Assert.ThrowsAsync<InvalidOperationException>(
                () => store.SyncAsync(CancellationToken.None)
            );

            Assert.Contains("missing parent", error.Message, StringComparison.Ordinal);
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }
}
