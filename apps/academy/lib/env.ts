import { z } from 'zod';

// A blank optional setting in a copied .env.example must not block sign-in.
const optionalSetting = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (typeof value === 'string' && !value.trim() ? undefined : value), schema.optional());

const EnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  // Transactional email + the base URL reset links point at. All optional so
  // an existing deploy that has never set them still boots — the features
  // that need them degrade with a clear message instead (see
  // emailConfigured() and app/forgot-password/actions.ts).
  RESEND_API_KEY: optionalSetting(z.string().min(1)),
  EMAIL_FROM: optionalSetting(z.string().min(1)),
  NEXT_PUBLIC_SITE_URL: optionalSetting(z.string().url()),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export type Env = z.infer<typeof EnvSchema>;
let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment variables:\n${issues}\nSee .env.example.`);
  }
  cached = parsed.data;
  return cached;
}
