const { createClient } = require("@supabase/supabase-js");
const { createSupabaseFetch } = require("./supabaseTimeoutFetch");

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
    throw new Error(
        "SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured."
    );
}

const supabase = createClient(
    supabaseUrl,
    supabaseKey,
    {
        global: {
            fetch: createSupabaseFetch()
        },
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false
        }
    }
);

module.exports = { supabase };