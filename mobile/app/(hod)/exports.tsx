import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { useTheme } from '../../src/hooks/useTheme';
import { downloadAndShareEndpoint, shareJsonAsCsv } from '../../src/lib/file-export';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export default function HodExportsScreen() {
  const { colors, typography } = useTheme();
  const [semester, setSemester] = useState<number | 'all'>('all');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  const semParam = semester === 'all' ? '' : `semester=${semester}`;

  const runExport = async (key: string, action: () => Promise<void>) => {
    setBusyKey(key);
    setError('');
    try {
      await action();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed. Please retry.';
      setError(msg);
      Alert.alert('Export failed', msg);
    } finally {
      setBusyKey(null);
    }
  };

  // Feature #9: Export Students Excel (backend returns JSON rows; export safely as CSV sheet)
  const handleStudentsExport = () =>
    runExport('students', async () => {
      const endpoint = semParam
        ? `${API_ENDPOINTS.HOD_EXPORT_STUDENTS}?${semParam}`
        : API_ENDPOINTS.HOD_EXPORT_STUDENTS;
      const result = await apiClient.get<{ data?: Record<string, unknown>[]; rows?: Record<string, unknown>[] } | Record<string, unknown>[]>(endpoint);
      const rows = Array.isArray(result)
        ? result
        : Array.isArray(result?.data)
        ? result.data
        : Array.isArray(result?.rows)
        ? result.rows
        : [];
      const suffix = semester === 'all' ? 'all' : `sem${semester}`;
      await shareJsonAsCsv(
        rows,
        `hod-students-${suffix}.csv`,
        'Share student list'
      );
    });

  // Feature #16: Registrations Workbook (.xlsx)
  const handleRegistrationsExport = () =>
    runExport('registrations', async () => {
      const qs = [semParam, 'format=xlsx'].filter(Boolean).join('&');
      const suffix = semester === 'all' ? 'all' : `sem${semester}`;
      await downloadAndShareEndpoint(
        `${API_ENDPOINTS.EXPORT_REGISTRATIONS}?${qs}`,
        `registrations-${suffix}.xlsx`,
        XLSX_MIME,
        'Share registrations workbook'
      );
    });

  return (
    <ScreenContainer scrollable>
      <Text style={[typography.h2, { color: colors.textPrimary }]}>Reports & exports</Text>
      <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2, marginBottom: 14 }]}>
        Choose a semester filter, then tap any report to download and open the share sheet.
      </Text>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {(['all', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const).map(sem => {
          const active = semester === sem;
          return (
            <Pressable
              key={String(sem)}
              onPress={() => setSemester(sem)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.primaryDark : colors.card,
                  borderColor: active ? colors.primaryDark : colors.border,
                },
              ]}
            >
              <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                {sem === 'all' ? 'All sems' : `Sem ${sem}`}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {error ? (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
          <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
        </View>
      ) : null}

      <GroupedSection
        title="Available exports"
        footer="Files are cached temporarily on your device and shared through the OS sheet (Drive, Mail, Excel, WhatsApp)."
      >
        <GroupedRow
          icon="people-outline"
          title="Export students sheet"
          subtitle={semester === 'all' ? 'All semesters (CSV)' : `Semester ${semester} (CSV)`}
          disabled={!!busyKey}
          rightElement={busyKey === 'students' ? <ActivityIndicator size="small" color={colors.primary} /> : undefined}
          onPress={() => { void handleStudentsExport(); }}
        />
        <GroupedRow
          icon="document-text-outline"
          title="Registrations workbook"
          subtitle={semester === 'all' ? 'All semesters (.xlsx)' : `Semester ${semester} (.xlsx)`}
          disabled={!!busyKey}
          rightElement={busyKey === 'registrations' ? <ActivityIndicator size="small" color={colors.primary} /> : undefined}
          onPress={() => { void handleRegistrationsExport(); }}
        />
      </GroupedSection>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  chips: { gap: 8, paddingBottom: 16 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  errorBox: { borderRadius: 12, padding: 12, marginBottom: 14 },
});
