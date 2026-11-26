using Visionary.Server.Dtos;

namespace Visionary.Server.Documents;

/// <summary>Loads the build-time Loro seeds copied next to the server binary.</summary>
public sealed class SeedCatalog(ServerOptions options)
{
    public byte[] Load(string kind)
    {
        if (!DocumentKinds.IsValid(kind))
        {
            throw new ArgumentOutOfRangeException(nameof(kind), kind, "Unsupported document kind.");
        }

        var path = Path.Combine(options.SeedDirectory, $"{kind}.loro");
        if (!File.Exists(path))
        {
            throw new FileNotFoundException($"Seed file for kind '{kind}' was not found.", path);
        }

        return File.ReadAllBytes(path);
    }
}
