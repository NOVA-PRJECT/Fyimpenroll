import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { projectReadData } from '@fyimp/contracts';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { useLocalClock } from '../../src/hooks/useLocalClock';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { CampusRosterSchema } from '../../src/api/schemas/portal.schema';
import {
  DeptPeriodSlotSchema,
  DeptSlotRosterSchema,
  RegistrationDefaultersSchema,
  type DeptPeriodSlot,
  type DeptSlotRoster,
  type RegistrationDefaulters,
} from '../../src/api/schemas/hod.schema';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Badge } from '../../src/components/common/Badge';
import { Button } from '../../src/components/common/Button';
import { Input } from '../../src/components/common/Input';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';
import { ActionSheetModal } from '../../src/components/native/ActionSheetModal';

type TabKey = 'campus' | 'periods' | 'defaulters';

function istDateOffset(daysBack = 0): string {
  return new Date(Date.now() + 5.5 * 3600000 - daysBack * 86400000).toISOString().slice(0, 10);
}

const statusLabel = (s: string) =>
  s === 'on_time'
    ? 'In'
    : s === 'late'
    ? 'Late'
    : s === 'early_leave'
    ? 'Early'
    : s === 'absent'
    ? 'Absent'
    : 'Pending';

export default function HodAttendanceScreen() {
  const { profile } = useAuth();
  const { colors, typography } = useTheme();
  const clock = useLocalClock();
  const deptId = profile?.department_id || '';
  const today = istDateOffset(0);
  const yesterday = istDateOffset(1);

  const [tab, setTab] = useState<TabKey>('campus');
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState('');
  const [campusFilter, setCampusFilter] = useState<'all' | 'absent' | 'pending'>('all');
  const [semester, setSemester] = useState<number>(1);
  const [defFilter, setDefFilter] = useState<'pending' | 'all'>('pending');
  const [activeSlot, setActiveSlot] = useState<DeptPeriodSlot | null>(null);
  const [dateSheetOpen, setDateSheetOpen] = useState(false);
  const [customDate, setCustomDate] = useState(date);

  // Feature #2: Campus Attendance Roster
  const campusQuery = useQuery({
    queryKey: ['hod', 'campus-roster', deptId, date],
    queryFn: () => apiClient.get(`${API_ENDPOINTS.CAMPUS_ROSTER}?date=${encodeURIComponent(date)}`),
    select: res => CampusRosterSchema.parse(projectReadData('/api/attendance/campus/roster', res, clock)).roster,
    enabled: !!deptId && tab === 'campus',
  });

  // Feature #3: Department Period Attendance (View-only)
  const slotsQuery = useQuery<DeptPeriodSlot[]>({
    queryKey: ['hod', 'dept-slots', deptId, semester, date],
    queryFn: () =>
      apiClient.get(
        `${API_ENDPOINTS.PERIOD_DEPT_SLOTS}?semester=${semester}&date=${encodeURIComponent(date)}`,
        { schema: DeptPeriodSlotSchema.array() }
      ),
    enabled: !!deptId && tab === 'periods',
  });

  const slotRosterQuery = useQuery<DeptSlotRoster>({
    queryKey: ['hod', 'dept-slot-roster', activeSlot?.id, date],
    queryFn: () =>
      apiClient.get(
        `${API_ENDPOINTS.PERIOD_DEPT_ROSTER}?slotId=${encodeURIComponent(activeSlot!.id)}&date=${encodeURIComponent(date)}`,
        { schema: DeptSlotRosterSchema }
      ),
    enabled: !!activeSlot?.id,
  });

  // Feature #5: Defaulters (Registration Status / Pending Submissions)
  const defaultersQuery = useQuery<RegistrationDefaulters>({
    queryKey: ['hod', 'defaulters', deptId, semester],
    queryFn: () =>
      apiClient.get(`${API_ENDPOINTS.FACULTY_DEFAULTERS}?semester=${semester}`, {
        schema: RegistrationDefaultersSchema,
      }),
    enabled: !!deptId && tab === 'defaulters',
  });

  const activeRefresh = async () => {
    if (tab === 'campus') await freshRead(() => campusQuery.refetch());
    else if (tab === 'periods') await freshRead(() => slotsQuery.refetch());
    else await freshRead(() => defaultersQuery.refetch());
  };

  const pullRefresh = usePullToRefresh(
    activeRefresh,
    campusQuery.isRefetching || slotsQuery.isRefetching || defaultersQuery.isRefetching
  );

  const filteredCampus = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (campusQuery.data ?? []).filter(s => {
      if (campusFilter === 'absent' && s.morning.status !== 'absent' && s.evening.status !== 'absent') return false;
      if (campusFilter === 'pending' && s.morning.status !== 'pending' && s.evening.status !== 'pending') return false;
      if (!q) return true;
      return s.full_name.toLowerCase().includes(q) || s.register_number.toLowerCase().includes(q);
    });
  }, [campusQuery.data, search, campusFilter]);

  const filteredDefaulters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (defaultersQuery.data?.students ?? []).filter(s => {
      if (defFilter === 'pending' && s.submitted) return false;
      if (!q) return true;
      return s.full_name.toLowerCase().includes(q);
    });
  }, [defaultersQuery.data, search, defFilter]);

  const shareDefaulters = async () => {
    if (!defaultersQuery.data) return;
    const lines = filteredDefaulters.map(
      (s, idx) => `${idx + 1}. ${s.full_name} (Sem ${s.current_semester}) — ${s.submitted ? 'Submitted' : 'Pending'}`
    );
    await Share.share({
      message: [`Semester ${semester} Registration Status (${lines.length})`, '', ...lines].join('\n'),
    });
  };

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing}
      refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      {/* Native Segmented Control */}
      <View style={[styles.segmented, { backgroundColor: colors.borderLight }]}>
        {([
          { key: 'campus', label: 'Campus' },
          { key: 'periods', label: 'Periods' },
          { key: 'defaulters', label: 'Defaulters' },
        ] as const).map(item => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => { setTab(item.key); setSearch(''); }}
              style={[
                styles.segment,
                active && { backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth },
              ]}
            >
              <Text
                style={[
                  typography.bodySmall,
                  { color: active ? colors.textPrimary : colors.textSecondary, fontWeight: active ? '700' : '500' },
                ]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {tab !== 'defaulters' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {[
            { label: 'Today', value: today },
            { label: 'Yesterday', value: yesterday },
          ].map(item => {
            const active = date === item.value;
            return (
              <Pressable
                key={item.label}
                onPress={() => setDate(item.value)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.primaryDark : colors.card,
                    borderColor: active ? colors.primaryDark : colors.border,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => { setCustomDate(date); setDateSheetOpen(true); }}
            style={[
              styles.chip,
              {
                backgroundColor: date !== today && date !== yesterday ? colors.primaryDark : colors.card,
                borderColor: date !== today && date !== yesterday ? colors.primaryDark : colors.border,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
              },
            ]}
          >
            <Ionicons
              name="calendar-outline"
              size={13}
              color={date !== today && date !== yesterday ? '#FFFFFF' : colors.primary}
            />
            <Text style={[typography.caption, { color: date !== today && date !== yesterday ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
              {date !== today && date !== yesterday ? date : 'Pick date'}
            </Text>
          </Pressable>
        </ScrollView>
      ) : null}

      {tab !== 'campus' ? (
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
      ) : null}

      {tab === 'campus' ? (
        <>
          <Input
            placeholder="Search name or register number"
            value={search}
            onChangeText={setSearch}
            leftIcon="search-outline"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={styles.filterRow}>
            {(['all', 'absent', 'pending'] as const).map(f => (
              <Pressable
                key={f}
                onPress={() => setCampusFilter(f)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: campusFilter === f ? colors.primary : colors.card,
                    borderColor: campusFilter === f ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: campusFilter === f ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                  {f === 'all' ? 'All' : f === 'absent' ? 'Missed' : 'Pending'}
                </Text>
              </Pressable>
            ))}
          </View>
          {campusQuery.isError ? (
            <ErrorView message={campusQuery.error.message} onRetry={() => freshRead(() => campusQuery.refetch())} />
          ) : campusQuery.isLoading ? (
            <SkeletonGroup>
              <Skeleton height={60} style={{ marginVertical: 4 }} />
              <Skeleton height={60} style={{ marginVertical: 4 }} />
            </SkeletonGroup>
          ) : (
            <GroupedSection title={`Students (${filteredCampus.length})`}>
              {filteredCampus.map(s => (
                <GroupedRow
                  key={s.id}
                  title={s.full_name}
                  subtitle={`${s.register_number} · Sem ${s.current_semester}`}
                  showChevron={false}
                  rightElement={
                    <View style={styles.badgesCol}>
                      <Badge
                        label={`AM: ${statusLabel(s.morning.status)}`}
                        variant={s.morning.status === 'absent' ? 'danger' : s.morning.status === 'pending' ? 'warning' : 'success'}
                      />
                      <Badge
                        label={`PM: ${statusLabel(s.evening.status)}`}
                        variant={s.evening.status === 'absent' ? 'danger' : s.evening.status === 'pending' ? 'warning' : 'success'}
                      />
                    </View>
                  }
                />
              ))}
              {filteredCampus.length === 0 ? (
                <GroupedRow title="No students match this filter" showChevron={false} />
              ) : null}
            </GroupedSection>
          )}
        </>
      ) : tab === 'periods' ? (
        slotsQuery.isError ? (
          <ErrorView message={slotsQuery.error.message} onRetry={() => freshRead(() => slotsQuery.refetch())} />
        ) : slotsQuery.isLoading ? (
          <SkeletonGroup>
            <Skeleton height={64} style={{ marginVertical: 4 }} />
            <Skeleton height={64} style={{ marginVertical: 4 }} />
          </SkeletonGroup>
        ) : (
          <GroupedSection title={`Sem ${semester} slots · ${date}`} footer="View-only period attendance.">
            {(slotsQuery.data ?? []).map(slot => (
              <GroupedRow
                key={slot.id}
                icon={slot.is_marked ? 'checkmark-circle' : 'time-outline'}
                iconBg={slot.is_marked ? colors.successLight : colors.warningLight}
                iconColor={slot.is_marked ? colors.success : colors.warning}
                title={`${slot.course_code || 'Course'} · P${slot.period_number ?? '—'}`}
                subtitle={`${slot.course_title || ''} · ${slot.start_time?.slice(0, 5) ?? ''}-${slot.end_time?.slice(0, 5) ?? ''}`}
                value={slot.is_marked ? `${slot.present_count}P / ${slot.absent_count}A` : 'Unmarked'}
                onPress={() => setActiveSlot(slot)}
              />
            ))}
            {(slotsQuery.data ?? []).length === 0 ? (
              <GroupedRow title="No slots scheduled for this date" showChevron={false} />
            ) : null}
          </GroupedSection>
        )
      ) : (
        <>
          {defaultersQuery.data ? (
            <View style={styles.defSummary}>
              <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
                {defaultersQuery.data.submitted_count}/{defaultersQuery.data.total_students} submitted
              </Text>
              <Button
                title="Share"
                variant="secondary"
                icon={<Ionicons name="share-outline" size={14} color={colors.textPrimary} />}
                onPress={() => { void shareDefaulters(); }}
                style={{ minHeight: 36, paddingHorizontal: 12 }}
                textStyle={{ fontSize: 13 }}
              />
            </View>
          ) : null}
          <Input
            placeholder="Search student name"
            value={search}
            onChangeText={setSearch}
            leftIcon="search-outline"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={styles.filterRow}>
            {(['pending', 'all'] as const).map(f => (
              <Pressable
                key={f}
                onPress={() => setDefFilter(f)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: defFilter === f ? colors.primary : colors.card,
                    borderColor: defFilter === f ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: defFilter === f ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                  {f === 'pending' ? 'Not submitted' : 'All'}
                </Text>
              </Pressable>
            ))}
          </View>
          {defaultersQuery.isError ? (
            <ErrorView message={defaultersQuery.error.message} onRetry={() => freshRead(() => defaultersQuery.refetch())} />
          ) : defaultersQuery.isLoading ? (
            <SkeletonGroup>
              <Skeleton height={54} style={{ marginVertical: 4 }} />
              <Skeleton height={54} style={{ marginVertical: 4 }} />
            </SkeletonGroup>
          ) : (
            <GroupedSection title={`Students (${filteredDefaulters.length})`} footer="Registration submission status for the current academic year.">
              {filteredDefaulters.map(s => (
                <GroupedRow
                  key={s.id}
                  title={s.full_name}
                  subtitle={`Semester ${s.current_semester}`}
                  showChevron={false}
                  rightElement={
                    <Badge
                      label={s.submitted ? 'Submitted' : 'Pending'}
                      variant={s.submitted ? 'success' : 'danger'}
                    />
                  }
                />
              ))}
              {filteredDefaulters.length === 0 ? (
                <GroupedRow title="No pending students" showChevron={false} />
              ) : null}
            </GroupedSection>
          )}
        </>
      )}

      {/* View-only Period Roster Sheet */}
      <ActionSheetModal
        visible={!!activeSlot}
        title={activeSlot ? `${activeSlot.course_code || 'Course'} · Period ${activeSlot.period_number ?? '—'}` : ''}
        subtitle={date}
        onClose={() => setActiveSlot(null)}
      >
        {slotRosterQuery.isPending ? (
          <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 20 }} />
        ) : slotRosterQuery.isError ? (
          <ErrorView
            message={slotRosterQuery.error.message}
            onRetry={() => { void slotRosterQuery.refetch(); }}
          />
        ) : (
          <>
            <View style={styles.filterRow}>
              <Badge label={`${slotRosterQuery.data.summary.present_count} Present`} variant="success" />
              <Badge label={`${slotRosterQuery.data.summary.absent_count} Absent`} variant="danger" />
              <Badge label={`${slotRosterQuery.data.summary.unmarked_count} Unmarked`} variant="neutral" />
            </View>
            <GroupedSection title={`Roster (${slotRosterQuery.data.summary.total_enrolled})`}>
              {slotRosterQuery.data.students.map(s => (
                <GroupedRow
                  key={s.id}
                  title={s.full_name}
                  subtitle={s.register_number || undefined}
                  showChevron={false}
                  rightElement={
                    <Badge
                      label={s.status === 'present' ? 'Present' : s.status === 'absent' ? 'Absent' : 'Unmarked'}
                      variant={s.status === 'present' ? 'success' : s.status === 'absent' ? 'danger' : 'neutral'}
                    />
                  }
                />
              ))}
            </GroupedSection>
          </>
        )}
      </ActionSheetModal>

      <ActionSheetModal
        visible={dateSheetOpen}
        title="Pick date"
        subtitle="YYYY-MM-DD (Asia/Kolkata)"
        onClose={() => setDateSheetOpen(false)}
        footer={
          <Button
            title="Apply date"
            disabled={!/^\d{4}-\d{2}-\d{2}$/.test(customDate.trim())}
            onPress={() => {
              setDate(customDate.trim());
              setDateSheetOpen(false);
            }}
          />
        }
      >
        <Input
          label="Date"
          value={customDate}
          onChangeText={setCustomDate}
          placeholder="2026-12-28"
          leftIcon="calendar-outline"
        />
      </ActionSheetModal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  segmented: { flexDirection: 'row', borderRadius: 12, padding: 3, marginBottom: 14 },
  segment: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  chips: { gap: 8, paddingBottom: 12 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  filterRow: { flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
  badgesCol: { alignItems: 'flex-end', gap: 4 },
  defSummary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
});
