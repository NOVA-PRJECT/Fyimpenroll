import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import {
  DirectorSettingsResponseSchema,
  DirectorTimetableResponseSchema,
  type DirectorSettingsResponse,
  type DirectorTimetableResponse,
} from '../../src/api/schemas/director.schema';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Badge } from '../../src/components/common/Badge';
import { Input } from '../../src/components/common/Input';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';

const DAYS = [
  { key: 1, short: 'Mon', label: 'Monday' },
  { key: 2, short: 'Tue', label: 'Tuesday' },
  { key: 3, short: 'Wed', label: 'Wednesday' },
  { key: 4, short: 'Thu', label: 'Thursday' },
  { key: 5, short: 'Fri', label: 'Friday' },
  { key: 6, short: 'Sat', label: 'Saturday' },
];

export default function DirectorTimetableScreen() {
  const { user } = useAuth();
  const { colors, typography } = useTheme();
  const [semester, setSemester] = useState(1);
  const [deptId, setDeptId] = useState<string>('ALL');
  const [day, setDay] = useState<number>(() => {
    const d = new Date(Date.now() + 5.5 * 3600000).getUTCDay();
    return d >= 1 && d <= 6 ? d : 1;
  });
  const [search, setSearch] = useState('');

  const settingsQuery = useQuery<DirectorSettingsResponse>({
    queryKey: ['director', 'settings', user?.id],
    queryFn: () =>
      apiClient.get(API_ENDPOINTS.DIRECTOR_SETTINGS, {
        schema: DirectorSettingsResponseSchema,
      }),
    enabled: !!user?.id,
  });

  const academicYear = settingsQuery.data?.settings?.academic_year;

  const timetableQuery = useQuery<DirectorTimetableResponse>({
    queryKey: ['director', 'timetable', user?.id, academicYear, semester, deptId],
    queryFn: () => {
      const params = [
        `academicYear=${encodeURIComponent(String(academicYear))}`,
        `semester=${semester}`,
        deptId !== 'ALL' ? `departmentId=${encodeURIComponent(deptId)}` : '',
      ]
        .filter(Boolean)
        .join('&');
      return apiClient.get(`${API_ENDPOINTS.TIMETABLE_ENTRIES}?${params}`, {
        schema: DirectorTimetableResponseSchema,
      });
    },
    enabled: !!user?.id && academicYear != null,
  });

  const pullRefresh = usePullToRefresh(
    () => freshRead(() => timetableQuery.refetch()),
    timetableQuery.isLoading || timetableQuery.isRefetching
  );

  const deptNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of timetableQuery.data?.departments ?? []) {
      map.set(d.id, d.name);
    }
    return map;
  }, [timetableQuery.data]);

  const dayEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (timetableQuery.data?.entries ?? [])
      .filter(e => Number(e.day) === day)
      .filter(e => {
        if (!q) return true;
        return (
          (e.courseCode || '').toLowerCase().includes(q) ||
          (e.courseName || '').toLowerCase().includes(q) ||
          (e.departmentId ? deptNames.get(e.departmentId) || '' : '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.period ?? 0) - (b.period ?? 0));
  }, [timetableQuery.data, day, search, deptNames]);

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing}
      refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      <View style={styles.topRow}>
        <Text style={[typography.h2, { color: colors.textPrimary }]}>
          Campus Timetable
        </Text>
        {academicYear != null ? <Badge label={`AY ${academicYear}`} variant="primary" /> : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(sem => {
          const active = semester === sem;
          return (
            <Pressable
              key={sem}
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
                Sem {sem}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {DAYS.map(d => {
          const active = day === d.key;
          return (
            <Pressable
              key={d.key}
              onPress={() => setDay(d.key)}
              style={[
                styles.dayPill,
                {
                  backgroundColor: active ? colors.primary : colors.card,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                {d.short}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {(timetableQuery.data?.departments.length ?? 0) > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Pressable
            onPress={() => setDeptId('ALL')}
            style={[
              styles.chip,
              {
                backgroundColor: deptId === 'ALL' ? colors.primaryDark : colors.card,
                borderColor: deptId === 'ALL' ? colors.primaryDark : colors.border,
              },
            ]}
          >
            <Text style={[typography.caption, { color: deptId === 'ALL' ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
              All depts
            </Text>
          </Pressable>
          {timetableQuery.data!.departments.map(dept => {
            const active = deptId === dept.id;
            return (
              <Pressable
                key={dept.id}
                onPress={() => setDeptId(dept.id)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.primaryDark : colors.card,
                    borderColor: active ? colors.primaryDark : colors.border,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                  {dept.code || dept.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <Input
        placeholder="Search course code, title, or department"
        value={search}
        onChangeText={setSearch}
        leftIcon="search-outline"
        autoCapitalize="none"
        autoCorrect={false}
      />

      {settingsQuery.isLoading || timetableQuery.isLoading ? (
        <SkeletonGroup>
          <Skeleton height={80} style={{ marginVertical: 5 }} />
          <Skeleton height={80} style={{ marginVertical: 5 }} />
        </SkeletonGroup>
      ) : settingsQuery.isError ? (
        <ErrorView message={settingsQuery.error.message} onRetry={() => { void settingsQuery.refetch(); }} />
      ) : academicYear == null ? (
        <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Ionicons name="settings-outline" size={32} color={colors.textMuted} />
          <Text style={[typography.bodyMedium, { color: colors.textPrimary, marginTop: 10 }]}>
            Set academic year in Settings first
          </Text>
        </View>
      ) : timetableQuery.isError ? (
        <ErrorView message={timetableQuery.error.message} onRetry={() => freshRead(() => timetableQuery.refetch())} />
      ) : dayEntries.length === 0 ? (
        <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Ionicons name="calendar-clear-outline" size={32} color={colors.textMuted} />
          <Text style={[typography.bodyMedium, { color: colors.textPrimary, marginTop: 10 }]}>
            No classes scheduled on {DAYS.find(d => d.key === day)?.label}
          </Text>
          {timetableQuery.data?.schedulingStatus === 'not_required' ? (
            <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 4 }]}>
              No classroom timetable required for this semester.
            </Text>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {dayEntries.map(entry => (
            <View
              key={entry.id}
              style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <View style={styles.cardTop}>
                <Badge label={`P${entry.period ?? '—'} · ${entry.courseCode || 'Course'}`} variant="primary" />
                {entry.isLabBlock ? <Badge label="Lab" variant="warning" /> : entry.status ? <Badge label={entry.status} variant="neutral" /> : null}
              </View>
              <Text style={[typography.bodyMedium, { color: colors.textPrimary, marginTop: 8 }]}>
                {entry.courseName || 'Untitled Course'}
              </Text>
              <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 4 }]}>
                {[
                  entry.departmentId ? deptNames.get(entry.departmentId) : null,
                  entry.category,
                  entry.credits != null ? `${entry.credits} cr` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          ))}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  chips: { gap: 8, paddingBottom: 12 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  dayPill: { minWidth: 52, borderWidth: 1, borderRadius: 12, paddingVertical: 8, alignItems: 'center' },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 14 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  empty: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 36, alignItems: 'center' },
});
