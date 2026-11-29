using LoroCs;
using LoroCs.Extensions;
using Visionary.Server.Dtos;
using Visionary.Server.Persistence;

namespace Visionary.Server.Documents;

/// <summary>
/// Creates documents by importing the authoritative seed for the requested
/// kind, validating its schema metadata, applying the requested title, and
/// persisting the resulting snapshot.
/// </summary>
public sealed class DocumentService(
    DocumentStore store,
    SeedCatalog seeds,
    TimeProvider timeProvider,
    ILogger<DocumentService> logger
)
{
    public async Task<DocumentSummaryDto> CreateAsync(
        string kind,
        string? title,
        CancellationToken cancellationToken
    )
    {
        var seed = seeds.Load(kind);
        using var document = new LoroDoc();
        var importStatus = document.Import(seed);
        if (importStatus.Pending is { Count: > 0 })
        {
            throw new InvalidOperationException(
                $"Seed '{kind}' has pending updates and is not a complete snapshot."
            );
        }

        ValidateSeed(document, kind);

        var finalTitle = string.IsNullOrWhiteSpace(title)
            ? DocumentKinds.DefaultTitle(kind)
            : title;
        using var titleText = document.GetText("title".ToLoroContainerIdLike());
        titleText.SpliceUtf16(0, titleText.LenUtf16(), finalTitle);
        document.Commit();

        var snapshot = document.ExportSnapshot();
        var now = ServerClock.FormatUtc(timeProvider.GetUtcNow());
        var id = Guid.NewGuid().ToString("D");
        var entity = new DocumentEntity
        {
            Id = id,
            Title = finalTitle,
            Kind = kind,
            Snapshot = snapshot,
            Pending = null,
            UpdatedAt = now,
        };

        await store.InsertAsync(entity, cancellationToken);
        logger.LogInformation("Created {Kind} document {DocumentId}", kind, id);

        return new DocumentSummaryDto(id, finalTitle, kind, now);
    }

    private static void ValidateSeed(LoroDoc document, string kind)
    {
        using var meta = document.GetMap("meta".ToLoroContainerIdLike());
        if (meta.GetValue() is not LoroValue.Map values)
        {
            throw new InvalidOperationException($"Seed '{kind}' has no meta map.");
        }

        if (
            !values.Value.TryGetValue("schemaVersion", out var schemaVersion)
            || ReadInteger(schemaVersion) != 1
        )
        {
            throw new InvalidOperationException(
                $"Seed '{kind}' must declare meta.schemaVersion = 1."
            );
        }

        if (
            !values.Value.TryGetValue("kind", out var metaKind)
            || metaKind is not LoroValue.String { Value: var metaKindValue }
            || !string.Equals(metaKindValue, kind, StringComparison.Ordinal)
        )
        {
            throw new InvalidOperationException(
                $"Seed '{kind}' must declare meta.kind = '{kind}'."
            );
        }
    }

    private static long? ReadInteger(LoroValue value) =>
        value switch
        {
            LoroValue.I64 integer => integer.Value,
            LoroValue.Double number when double.IsInteger(number.Value) => (long)number.Value,
            _ => null,
        };
}
