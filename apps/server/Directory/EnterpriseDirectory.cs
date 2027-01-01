using System.Globalization;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace Visionary.Server.EnterpriseDirectory;

public sealed record EnterpriseDirectoryOptions(
    string DataPath,
    string? SourcePath,
    string? SourceUrl,
    string? SourceToken,
    string? SyncToken,
    int SyncMinutes
);

public sealed record DirectoryDepartmentDto(string Id, string Name, string? ParentId);

public sealed record DirectoryUserDto(
    string Id,
    string Name,
    string? Email,
    string? AvatarUrl,
    IReadOnlyList<string> DepartmentIds
);

public sealed record EnterpriseDirectorySnapshot(
    string SyncedAt,
    IReadOnlyList<DirectoryUserDto> Users,
    IReadOnlyList<DirectoryDepartmentDto> Departments
)
{
    public static EnterpriseDirectorySnapshot Empty { get; } =
        new(string.Empty, [], []);
}

public sealed record DirectorySearchResult(
    string SyncedAt,
    IReadOnlyList<DirectoryUserDto> Users,
    IReadOnlyList<DirectoryDepartmentDto> Departments
);

public sealed record DirectorySyncResult(string SyncedAt, int UserCount, int DepartmentCount);

internal sealed record DirectoryFeed(
    IReadOnlyList<DirectoryFeedDepartment>? Departments,
    IReadOnlyList<DirectoryFeedUser>? Users
);

internal sealed record DirectoryFeedDepartment(string Id, string Name, string? ParentId);

internal sealed record DirectoryFeedUser(
    string Id,
    string Name,
    string? Email,
    string? AvatarUrl,
    IReadOnlyList<string>? DepartmentIds
);

/// <summary>
/// Persists one normalized enterprise directory snapshot and refreshes it from
/// the configured connector endpoint or file. The connector is responsible for
/// translating DingTalk/Feishu/LDAP into the feed schema; this store only
/// validates and serves the result.
/// </summary>
public sealed class EnterpriseDirectoryStore(
    EnterpriseDirectoryOptions options,
    IHttpClientFactory httpClientFactory,
    TimeProvider timeProvider,
    ILogger<EnterpriseDirectoryStore> logger
)
{
    private static readonly JsonSerializerOptions FeedJson = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
    };

    private readonly SemaphoreSlim gate = new(1, 1);
    private EnterpriseDirectorySnapshot? snapshot;

    public async Task<EnterpriseDirectorySnapshot> GetAsync(CancellationToken cancellationToken)
    {
        if (snapshot is not null) return snapshot;
        await gate.WaitAsync(cancellationToken);
        try
        {
            snapshot ??= await LoadAsync(cancellationToken);
            return snapshot;
        }
        finally
        {
            gate.Release();
        }
    }

    public async Task<DirectorySearchResult> SearchAsync(
        string? query,
        int limit,
        CancellationToken cancellationToken
    )
    {
        var current = await GetAsync(cancellationToken);
        var keyword = (query ?? string.Empty).Trim();
        var take = Math.Clamp(limit, 1, 200);
        var users = keyword.Length == 0
            ? current.Users.Take(take).ToArray()
            : current
                .Users.Where(user =>
                    user.Name.Contains(keyword, StringComparison.OrdinalIgnoreCase)
                    || (user.Email?.Contains(keyword, StringComparison.OrdinalIgnoreCase) ?? false)
                    || user.Id.Contains(keyword, StringComparison.Ordinal)
                )
                .Take(take)
                .ToArray();
        var departmentById = current.Departments.ToDictionary(
            department => department.Id,
            StringComparer.Ordinal
        );
        var relevantDepartments = new HashSet<string>(StringComparer.Ordinal);
        foreach (var user in users)
        {
            foreach (var departmentId in user.DepartmentIds)
            {
                string? currentId = departmentId;
                while (
                    currentId is not null
                    && relevantDepartments.Add(currentId)
                    && departmentById.TryGetValue(currentId, out var department)
                )
                {
                    currentId = department.ParentId;
                }
            }
        }
        return new DirectorySearchResult(
            current.SyncedAt,
            users,
            current
                .Departments.Where(department => relevantDepartments.Contains(department.Id))
                .ToArray()
        );
    }

    public async Task<DirectorySyncResult> SyncAsync(CancellationToken cancellationToken)
    {
        if (
            string.IsNullOrWhiteSpace(options.SourcePath)
            && string.IsNullOrWhiteSpace(options.SourceUrl)
        )
        {
            throw new InvalidOperationException("Directory source is not configured");
        }

        await gate.WaitAsync(cancellationToken);
        try
        {
            var feed = await ReadFeedAsync(cancellationToken);
            var next = Normalize(feed);
            await SaveAsync(next, cancellationToken);
            snapshot = next;
            logger.LogInformation(
                "Enterprise directory synced: {UserCount} users, {DepartmentCount} departments",
                next.Users.Count,
                next.Departments.Count
            );
            return new DirectorySyncResult(next.SyncedAt, next.Users.Count, next.Departments.Count);
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<DirectoryFeed> ReadFeedAsync(CancellationToken cancellationToken)
    {
        string json;
        if (!string.IsNullOrWhiteSpace(options.SourceUrl))
        {
            var client = httpClientFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(30);
            using var request = new HttpRequestMessage(HttpMethod.Get, options.SourceUrl);
            if (!string.IsNullOrWhiteSpace(options.SourceToken))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue(
                    "Bearer",
                    options.SourceToken
                );
            }
            using var response = await client.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                cancellationToken
            );
            response.EnsureSuccessStatusCode();
            json = await response.Content.ReadAsStringAsync(cancellationToken);
        }
        else
        {
            json = await File.ReadAllTextAsync(options.SourcePath!, cancellationToken);
        }

        return JsonSerializer.Deserialize<DirectoryFeed>(json, FeedJson)
            ?? throw new InvalidOperationException("Directory source returned an empty payload");
    }

    private EnterpriseDirectorySnapshot Normalize(DirectoryFeed feed)
    {
        var departments = new List<DirectoryDepartmentDto>();
        var departmentIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var source in feed.Departments ?? [])
        {
            var id = source.Id?.Trim();
            var name = source.Name?.Trim();
            if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(name))
            {
                throw new InvalidOperationException("Every department requires id and name");
            }
            if (!departmentIds.Add(id))
            {
                throw new InvalidOperationException($"Duplicate department id {id}");
            }
            departments.Add(new DirectoryDepartmentDto(id, name, NullIfEmpty(source.ParentId)));
        }

        var byId = departments.ToDictionary(department => department.Id, StringComparer.Ordinal);
        foreach (var department in departments)
        {
            if (department.ParentId is { } parentId && !byId.ContainsKey(parentId))
            {
                throw new InvalidOperationException(
                    $"Department {department.Id} references missing parent {parentId}"
                );
            }
        }
        foreach (var department in departments)
        {
            var seen = new HashSet<string>(StringComparer.Ordinal) { department.Id };
            var parentId = department.ParentId;
            while (parentId is not null)
            {
                if (!seen.Add(parentId))
                {
                    throw new InvalidOperationException(
                        $"Department hierarchy contains a cycle at {parentId}"
                    );
                }
                parentId = byId[parentId].ParentId;
            }
        }

        var users = new List<DirectoryUserDto>();
        var userIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var source in feed.Users ?? [])
        {
            var id = source.Id?.Trim();
            var name = source.Name?.Trim();
            if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(name))
            {
                throw new InvalidOperationException("Every user requires id and name");
            }
            if (!userIds.Add(id))
            {
                throw new InvalidOperationException($"Duplicate user id {id}");
            }
            var memberships = (source.DepartmentIds ?? [])
                .Select(value => value?.Trim())
                .Where(value => !string.IsNullOrEmpty(value) && departmentIds.Contains(value))
                .Select(value => value!)
                .Distinct(StringComparer.Ordinal)
                .OrderBy(value => value, StringComparer.Ordinal)
                .ToArray();
            users.Add(
                new DirectoryUserDto(
                    id,
                    name,
                    NullIfEmpty(source.Email),
                    NullIfEmpty(source.AvatarUrl),
                    memberships
                )
            );
        }

        return new EnterpriseDirectorySnapshot(
            timeProvider.GetUtcNow().ToString("O", CultureInfo.InvariantCulture),
            users.OrderBy(user => user.Name, StringComparer.Ordinal).ToArray(),
            departments.OrderBy(department => department.Name, StringComparer.Ordinal).ToArray()
        );
    }

    private async Task<EnterpriseDirectorySnapshot> LoadAsync(CancellationToken cancellationToken)
    {
        if (!File.Exists(options.DataPath)) return EnterpriseDirectorySnapshot.Empty;
        var json = await File.ReadAllTextAsync(options.DataPath, cancellationToken);
        return JsonSerializer.Deserialize<EnterpriseDirectorySnapshot>(json, FeedJson)
            ?? EnterpriseDirectorySnapshot.Empty;
    }

    private async Task SaveAsync(
        EnterpriseDirectorySnapshot next,
        CancellationToken cancellationToken
    )
    {
        var directory = Path.GetDirectoryName(options.DataPath);
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
        var temporary = $"{options.DataPath}.{Guid.NewGuid():N}.tmp";
        try
        {
            await File.WriteAllTextAsync(
                temporary,
                JsonSerializer.Serialize(next, FeedJson),
                cancellationToken
            );
            File.Move(temporary, options.DataPath, true);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }

    private static string? NullIfEmpty(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}

public sealed class EnterpriseDirectorySyncService(
    EnterpriseDirectoryStore store,
    EnterpriseDirectoryOptions options,
    ILogger<EnterpriseDirectorySyncService> logger
) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (
            options.SyncMinutes <= 0
            || (
                string.IsNullOrWhiteSpace(options.SourcePath)
                && string.IsNullOrWhiteSpace(options.SourceUrl)
            )
        )
        {
            return;
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await store.SyncAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Enterprise directory sync failed");
            }

            try
            {
                await Task.Delay(TimeSpan.FromMinutes(options.SyncMinutes), stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
        }
    }
}
