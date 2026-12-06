import { createClient } from '@supabase/supabase-js';

// These two values are PUBLIC by design (they are the "front door" of the database).
// The real protection is the security rules in supabase/schema.sql.
// To reuse this app for another club, change them here or set them as environment variables on Vercel.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://ausivbeivzzhbahmrwai.supabase.co';
const key =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_iy0o3_agxTTyp6kPFFjSHA_01yDZZc3';

export const supabase = createClient(url, key);

// Calls a database function and turns errors into a normal Error with a readable message.
export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

export async function must(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}
