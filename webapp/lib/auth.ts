import "server-only";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { magicLink } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { sha256 } from "@/lib/api";
import { sendSignInEmail } from "@/lib/mail";
import { PREVIEW_ALIAS, PROD_HOSTS, STAGE_HOST } from "@/lib/origins";
import { prisma } from "@/lib/prisma";

export const TERMS_VERSION = "2026-12";

export const emailHash = (email: string) => sha256(email.trim().toLowerCase());

export async function isSuspendedEmail(email: string): Promise<boolean> {
  return !!(await prisma.suspendedEmail.findUnique({ where: { emailHash: emailHash(email) }, select: { emailHash: true } }));
}

export async function isSuspendedUser(userId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { suspendedAt: true } });
  return !!u?.suspendedAt;
}

const hosts = [
  ...PROD_HOSTS,
  STAGE_HOST,
  PREVIEW_ALIAS,
  process.env.VERCEL_URL,
  process.env.VERCEL_BRANCH_URL, // exact hosts of this deployment
  ...(process.env.NODE_ENV !== "production" ? ["localhost:*"] : []),
].filter(Boolean) as string[];

const suspended = () => new APIError("FORBIDDEN", { message: "This account is suspended." });

export const auth = betterAuth({
  // BETTER_AUTH_URL is set only in Production; otherwise the host is taken from the request and
  // must be in the list. No "*.vercel.app" wildcard: that would trust other people's deployments.
  baseURL: process.env.BETTER_AUTH_URL ?? { allowedHosts: hosts, protocol: process.env.NODE_ENV === "production" ? "https" : "auto" },
  secret: process.env.BETTER_AUTH_SECRET,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: { enabled: false },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      disableDefaultScope: true,
      scope: ["openid", "email"],
      mapProfileToUser: () => ({ name: "", image: undefined }), // keep neither name nor avatar
    },
  },
  account: { accountLinking: { enabled: true, trustedProviders: ["google"] } },
  user: {
    additionalFields: {
      displayName: { type: "string", required: false, input: false },
      termsAcceptedAt: { type: "date", required: false, input: false },
    },
  },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 }, // no cookieCache: suspension must bite at once
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 100,
    customRules: { "/sign-in/magic-link": { window: 60, max: 20 } /* per network address; a school class shares one. Per email: mail-hour/mail-day in lib/ratelimit.ts */, "/magic-link/verify": { window: 60, max: 10 }, "/get-session": false },
  },
  advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip"] } }, // set by Vercel, one address, not client-settable
  databaseHooks: {
    user: {
      create: {
        before: async (u) => {
          if (await isSuspendedEmail(u.email)) throw suspended();
          return { data: { ...u, name: "", image: null } };
        },
      },
    },
    session: {
      create: {
        before: async (s) => {
          if (await isSuspendedUser(s.userId)) throw suspended();
          return { data: { ...s, ipAddress: null, userAgent: null } };
        },
      },
      update: {
        before: async (s) => ({ data: { ...s, ...("ipAddress" in s ? { ipAddress: null } : {}), ...("userAgent" in s ? { userAgent: null } : {}) } }),
      },
    },
    account: {
      create: { before: async (a) => ({ data: { ...a, accessToken: null, refreshToken: null, idToken: null } }) },
      update: { before: async (a) => ({ data: { ...a, accessToken: null, refreshToken: null, idToken: null } }) },
    },
  },
  plugins: [
    magicLink({
      expiresIn: 600,
      storeToken: "hashed",
      sendMagicLink: async ({ email, url }) => {
        await sendSignInEmail(email, url);
      },
    }),
    nextCookies(), // must be last
  ],
});

export type Auth = typeof auth;
