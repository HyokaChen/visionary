using Microsoft.EntityFrameworkCore;

namespace Visionary.Server.Persistence;

public sealed class VisionaryDbContext(DbContextOptions<VisionaryDbContext> options)
    : DbContext(options)
{
    public DbSet<DocumentEntity> Documents => Set<DocumentEntity>();

    public DbSet<DocumentUpdateEntity> DocumentUpdates => Set<DocumentUpdateEntity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        var documents = modelBuilder.Entity<DocumentEntity>();
        documents.ToTable("Documents");
        documents.HasKey(document => document.Id);
        documents.Property(document => document.Id).HasColumnName("Id").HasColumnType("TEXT");
        documents
            .Property(document => document.Title)
            .HasColumnName("Title")
            .HasColumnType("TEXT")
            .IsRequired();
        documents
            .Property(document => document.Kind)
            .HasColumnName("Kind")
            .HasColumnType("TEXT")
            .IsRequired();
        documents
            .Property(document => document.Snapshot)
            .HasColumnName("Snapshot")
            .HasColumnType("BLOB")
            .IsRequired();
        documents
            .Property(document => document.Pending)
            .HasColumnName("Pending")
            .HasColumnType("BLOB");
        documents
            .Property(document => document.UpdatedAt)
            .HasColumnName("UpdatedAt")
            .HasColumnType("TEXT")
            .IsRequired();

        var updates = modelBuilder.Entity<DocumentUpdateEntity>();
        updates.ToTable("DocumentUpdates");
        updates.HasKey(update => update.Id);
        updates
            .Property(update => update.Id)
            .HasColumnName("Id")
            .HasColumnType("INTEGER")
            .ValueGeneratedOnAdd();
        updates
            .Property(update => update.DocumentId)
            .HasColumnName("DocumentId")
            .HasColumnType("TEXT")
            .IsRequired();
        updates
            .Property(update => update.Payload)
            .HasColumnName("Payload")
            .HasColumnType("BLOB")
            .IsRequired();
        updates
            .Property(update => update.ReceivedAt)
            .HasColumnName("ReceivedAt")
            .HasColumnType("TEXT")
            .IsRequired();
        updates.HasIndex(update => update.DocumentId);
    }
}
