/* Configuração pública do Supabase.
   A publishable key pode ficar no navegador. Nunca coloque service_role/secret aqui. */
const SUPABASE_URL = 'https://mqucbxcjostusmpqargd.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_M9PoBnI5j35nxeDykf_BCw_u_s3QVGq';
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
