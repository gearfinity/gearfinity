import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";

// One client per server instance. Runtime traffic goes over the POOLED url (PgBouncer), which suits
// many short-lived serverless instances; the CLI uses the unpooled url (prisma.config.ts).
const g = globalThis as unknown as { prisma?: PrismaClient };
export const prisma = g.prisma ?? new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, max: 5 }) });
if (process.env.NODE_ENV !== "production") g.prisma = prisma;

/** The client handed to a `prisma.$transaction(async (tx) => ...)` callback. */
export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
