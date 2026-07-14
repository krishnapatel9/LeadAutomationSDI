import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"]
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

// Enable Write-Ahead Logging (WAL) for SQLite to allow concurrent reads/writes without lockups
prisma.$queryRawUnsafe("PRAGMA journal_mode=WAL;").catch((err) => {
  console.error("Failed to enable WAL mode on SQLite database:", err);
});

// Ensure indexes on TargetWebsite are registered (Batch 2 index optimization)
prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "TargetWebsite_websiteUrl_idx" ON "TargetWebsite" ("websiteUrl");').catch(() => undefined);
prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "TargetWebsite_contactPageUrl_idx" ON "TargetWebsite" ("contactPageUrl");').catch(() => undefined);

