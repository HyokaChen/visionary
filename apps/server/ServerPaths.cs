using System.Globalization;

namespace Visionary.Server;

public sealed record ServerOptions(string DatabasePath, string SeedDirectory);

public static class ServerPaths
{
    /// <summary>
    /// Locates the server project directory for the default database and seed
    /// locations. Works both from the repository root and from the project
    /// directory, including when the app runs from bin/Debug/net10.0.
    /// </summary>
    public static string FindServerProjectDirectory(string contentRootPath)
    {
        var candidates = new[]
        {
            contentRootPath,
            Directory.GetCurrentDirectory(),
            AppContext.BaseDirectory,
        };
        foreach (var candidate in candidates)
        {
            if (string.IsNullOrWhiteSpace(candidate))
            {
                continue;
            }

            var directory = new DirectoryInfo(Path.GetFullPath(candidate));
            while (directory is not null)
            {
                if (File.Exists(Path.Combine(directory.FullName, "Visionary.Server.csproj")))
                {
                    return directory.FullName;
                }

                var nested = Path.Combine(directory.FullName, "apps", "server");
                if (File.Exists(Path.Combine(nested, "Visionary.Server.csproj")))
                {
                    return nested;
                }

                directory = directory.Parent;
            }
        }

        throw new InvalidOperationException(
            "Could not locate apps/server/Visionary.Server.csproj from the current content root."
        );
    }
}

public static class ServerClock
{
    public static string FormatUtc(DateTimeOffset value) =>
        value.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture);
}
