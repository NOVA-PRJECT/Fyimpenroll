/**
 * Application environment configuration
 * Sourced strictly from EXPO_PUBLIC_* variables
 */

const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const portalUrl = process.env.EXPO_PUBLIC_PORTAL_URL;

if (!apiBaseUrl) {
  throw new Error('Missing required environment variable: EXPO_PUBLIC_API_BASE_URL');
}
if (!supabaseUrl) {
  throw new Error('Missing required environment variable: EXPO_PUBLIC_SUPABASE_URL');
}
if (!supabaseAnonKey) {
  throw new Error('Missing required environment variable: EXPO_PUBLIC_SUPABASE_ANON_KEY');
}
if (!portalUrl) throw new Error('Missing required environment variable: EXPO_PUBLIC_PORTAL_URL');
const { serviceUrl } = require('./service-url.cjs') as {
  serviceUrl(key: string, value: string, allowLocalHttp: boolean): string
}
const local = __DEV__ && process.env.EXPO_PUBLIC_ALLOW_LOCAL_HTTP === 'true'

export const ENV = {
  API_BASE_URL: serviceUrl('EXPO_PUBLIC_API_BASE_URL', apiBaseUrl, local),
  SUPABASE_URL: serviceUrl('EXPO_PUBLIC_SUPABASE_URL', supabaseUrl, local),
  SUPABASE_ANON_KEY: supabaseAnonKey,
  PORTAL_URL: serviceUrl('EXPO_PUBLIC_PORTAL_URL', portalUrl, local),
}
