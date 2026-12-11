
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { env } from "./environment";

let supabaseClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
    if (supabaseClient) {
        return supabaseClient;
    }

    if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
        throw new Error("Supabase environment variables are not configured.");
    }

    supabaseClient = createClient(
        env.SUPABASE_URL,
        env.SUPABASE_SECRET_KEY,
        {
            auth: {
                autoRefreshToken: false,
                persistSession: false,
            },
        }
    );

    return supabaseClient;
}
