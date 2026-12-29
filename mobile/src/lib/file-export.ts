import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { ENV } from '../config/env';
import { supabase } from './supabase';

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function csvCell(value: unknown): string {
  const raw = value == null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export async function downloadAndShareEndpoint(
  endpoint: string,
  filename: string,
  mimeType: string,
  dialogTitle: string
): Promise<void> {
  const url = `${ENV.API_BASE_URL.replace(/\/$/, '')}/${endpoint.replace(/^\//, '')}`;
  const destination = new File(Paths.cache, filename);
  const headers = await authHeaders();
  const file = await File.downloadFileAsync(url, destination, {
    headers,
    idempotent: true,
  });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle });
  }
}

export async function shareJsonAsCsv(
  rows: Record<string, unknown>[],
  filename: string,
  dialogTitle: string
): Promise<void> {
  if (!rows.length) {
    throw new Error('No records available to export for this selection.');
  }
  const headers = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const lines = [
    headers.map(csvCell).join(','),
    ...rows.map(row => headers.map(h => {
      const val = row[h];
      return csvCell(typeof val === 'object' && val !== null ? JSON.stringify(val) : val);
    }).join(',')),
  ];
  const file = new File(Paths.cache, filename);
  file.create({ overwrite: true, intermediates: true });
  file.write(lines.join('\n'));
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle });
  }
}
