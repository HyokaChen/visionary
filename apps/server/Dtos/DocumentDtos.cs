namespace Visionary.Server.Dtos;

public sealed record DocumentSummaryDto(string Id, string Title, string Kind, string UpdatedAt);

public sealed record CreateDocumentRequest(string? Kind, string? Title);

public static class DocumentKinds
{
    public const string Document = "document";
    public const string Database = "database";
    public const string Presentation = "presentation";

    public static bool IsValid(string? kind) => kind is Document or Database or Presentation;

    public static string DefaultTitle(string kind) =>
        kind switch
        {
            Document => "Untitled",
            Database => "Untitled database",
            Presentation => "Untitled presentation",
            _ => throw new ArgumentOutOfRangeException(
                nameof(kind),
                kind,
                "Unsupported document kind."
            ),
        };
}
