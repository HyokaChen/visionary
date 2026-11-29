using Microsoft.EntityFrameworkCore;
using Visionary.Server.Dtos;

namespace Visionary.Server.Persistence;

public sealed record DocumentRoomState(
    string Id,
    string Title,
    string Kind,
    byte[] Snapshot,
    byte[]? Pending,
    IReadOnlyList<byte[]> Updates
);

/// <summary>
/// All SQLite access for documents. Every method creates a short-lived context
/// so rooms never share a DbContext across concurrent operations.
/// </summary>
public sealed class DocumentStore(IDbContextFactory<VisionaryDbContext> contextFactory)
{
    public async Task<IReadOnlyList<DocumentSummaryDto>> ListAsync(
        CancellationToken cancellationToken
    )
    {
        await using var db = await contextFactory.CreateDbContextAsync(cancellationToken);
        return await db
            .Documents.AsNoTracking()
            .OrderByDescending(document => document.UpdatedAt)
            .Select(document => new DocumentSummaryDto(
                document.Id,
                document.Title,
                document.Kind,
                document.UpdatedAt
            ))
            .ToListAsync(cancellationToken);
    }

    public async Task<DocumentSummaryDto?> GetSummaryAsync(
        string documentId,
        CancellationToken cancellationToken
    )
    {
        await using var db = await contextFactory.CreateDbContextAsync(cancellationToken);
        return await db
            .Documents.AsNoTracking()
            .Where(document => document.Id == documentId)
            .Select(document => new DocumentSummaryDto(
                document.Id,
                document.Title,
                document.Kind,
                document.UpdatedAt
            ))
            .SingleOrDefaultAsync(cancellationToken);
    }

    public async Task<DocumentRoomState?> LoadRoomStateAsync(
        string documentId,
        CancellationToken cancellationToken
    )
    {
        await using var db = await contextFactory.CreateDbContextAsync(cancellationToken);
        var document = await db
            .Documents.AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.Id == documentId, cancellationToken);
        if (document is null)
        {
            return null;
        }

        var updates = await db
            .DocumentUpdates.AsNoTracking()
            .Where(update => update.DocumentId == documentId)
            .OrderBy(update => update.Id)
            .Select(update => update.Payload)
            .ToListAsync(cancellationToken);

        return new DocumentRoomState(
            document.Id,
            document.Title,
            document.Kind,
            document.Snapshot,
            document.Pending,
            updates
        );
    }

    public async Task InsertAsync(DocumentEntity document, CancellationToken cancellationToken)
    {
        await using var db = await contextFactory.CreateDbContextAsync(cancellationToken);
        db.Documents.Add(document);
        await db.SaveChangesAsync(cancellationToken);
    }

    public async Task AppendUpdatesAsync(
        string documentId,
        IReadOnlyList<byte[]> updates,
        string title,
        string updatedAt,
        string receivedAt,
        CancellationToken cancellationToken
    )
    {
        if (updates.Count == 0)
        {
            return;
        }

        await using var db = await contextFactory.CreateDbContextAsync(cancellationToken);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);

        var entities = new DocumentUpdateEntity[updates.Count];
        for (var index = 0; index < updates.Count; index++)
        {
            entities[index] = new DocumentUpdateEntity
            {
                DocumentId = documentId,
                Payload = updates[index],
                ReceivedAt = receivedAt,
            };
        }

        db.DocumentUpdates.AddRange(entities);
        await db.SaveChangesAsync(cancellationToken);

        var affected = await db
            .Documents.Where(document => document.Id == documentId)
            .ExecuteUpdateAsync(
                setters =>
                    setters
                        .SetProperty(document => document.Title, title)
                        .SetProperty(document => document.UpdatedAt, updatedAt),
                cancellationToken
            );
        if (affected == 0)
        {
            throw new InvalidOperationException($"Document '{documentId}' no longer exists.");
        }

        await transaction.CommitAsync(cancellationToken);
    }

    public async Task CheckpointAsync(
        string documentId,
        byte[] snapshot,
        byte[]? pending,
        CancellationToken cancellationToken
    )
    {
        await using var db = await contextFactory.CreateDbContextAsync(cancellationToken);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);

        var affected = await db
            .Documents.Where(document => document.Id == documentId)
            .ExecuteUpdateAsync(
                setters =>
                    setters
                        .SetProperty(document => document.Snapshot, snapshot)
                        .SetProperty(document => document.Pending, pending),
                cancellationToken
            );
        if (affected == 0)
        {
            throw new InvalidOperationException($"Document '{documentId}' no longer exists.");
        }

        await db
            .DocumentUpdates.Where(update => update.DocumentId == documentId)
            .ExecuteDeleteAsync(cancellationToken);

        await transaction.CommitAsync(cancellationToken);
    }
}
