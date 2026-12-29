import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { freshRead } from '../../src/lib/data-refresh';
import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Modal, TextInput, Button, Pressable } from 'react-native';
import { isValidRegisterNumber, normalizeRegisterNumber, registerNumberErrorMessage } from '@fyimp/contracts';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../src/hooks/useAuth';
import { useSemester } from '../../src/hooks/useSemester';
import { useTheme } from '../../src/hooks/useTheme';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import { queryKeys } from '../../src/lib/query-client';
import { StudentDashboardSchema, type StudentDashboard } from '../../src/api/schemas/student.schema';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Card } from '../../src/components/common/Card';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { Badge } from '../../src/components/common/Badge';
import { ErrorView } from '../../src/components/common/ErrorView';
import { ActionSheetModal, SheetOptionRow } from '../../src/components/native/ActionSheetModal';

export default function StudentHomeScreen() {
  const router = useRouter();
  const { user, profile, refreshProfile } = useAuth();
  const { activeSemester, availableSemesters, setActiveSemester } = useSemester();
  const { colors, typography } = useTheme();
  const [semSheetOpen, setSemSheetOpen] = useState(false);
  const [editRegOpen, setEditRegOpen] = useState(false);
  const [regInput, setRegInput] = useState('');
  const [regSaving, setRegSaving] = useState(false);
  const [regError, setRegError] = useState('');

  const userId = user?.id || '';
  const completed = profile?.current_semester === 11;

  const { data, isLoading, error, refetch, isRefetching } = useQuery<StudentDashboard>({
    queryKey: queryKeys.student.dashboard(userId, activeSemester, new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)),
    queryFn: () =>
      apiClient.get(
        `${API_ENDPOINTS.STUDENT_DASHBOARD}?semester=${activeSemester}`,
        { schema: StudentDashboardSchema }
      ),
    enabled: !!userId,
  });
  const pullRefresh = usePullToRefresh(() => freshRead(() => refetch()), isLoading || isRefetching);

  if (error && !data) return <ScreenContainer><ErrorView message={error.message} onRetry={() => freshRead(() => refetch())} /></ScreenContainer>;

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing} refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      {/* Welcome Banner */}
      <View style={styles.welcomeSection}>
        <View style={styles.topMetaRow}>
          <Text style={[typography.caption, { color: colors.textSecondary, letterSpacing: 1.5 }]}>YOUR CAMPUS AT A GLANCE</Text>
          {availableSemesters.length > 1 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Switch semester"
              onPress={() => setSemSheetOpen(true)}
              style={[styles.semChip, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <Text style={[typography.caption, { color: colors.primary, fontWeight: '700' }]}>Sem {activeSemester}</Text>
              <Ionicons name="chevron-down" size={13} color={colors.primary} />
            </Pressable>
          ) : null}
        </View>
        <Text style={[typography.h2, { color: colors.textPrimary }]}>
          Hello, {profile?.full_name || 'Student'}
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {completed ? 'Programme completed (Semester 11)' : `Semester ${activeSemester}`} • {profile?.department_name || 'Academic Dept'}
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Edit register number"
          onPress={() => { setRegInput(profile?.register_number?.value?.toUpperCase() || ''); setRegError(''); setEditRegOpen(true); }}
          style={{ marginTop: 8, alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 10 }}
        >
          <Text style={[typography.bodySmall, { color: colors.primary }]}>
            Reg: {profile?.register_number?.value || 'Not set'} · Edit
          </Text>
        </TouchableOpacity>
        {completed && <Text style={[typography.body, { color: colors.textSecondary, marginTop: 12 }]}>Your academic history and credit ledger remain available while your account awaits graduation deletion. New registrations and campus sign-ins are closed.</Text>}
      </View>

      <Modal visible={editRegOpen} transparent animationType="fade" onRequestClose={() => { if (!regSaving) setEditRegOpen(false); }}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: colors.card, borderRadius: 16, padding: 20, gap: 12 }}>
            <Text style={[typography.h3, { color: colors.textPrimary }]}>Edit register number</Text>
            <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
              {profile?.register_number?.format_hint || registerNumberErrorMessage(profile?.register_number?.department_code, profile?.register_number?.academic_year_joined)}
            </Text>
            <TextInput
              accessibilityLabel="University register number"
              placeholder={profile?.register_number?.expected_prefix ? `${profile.register_number.expected_prefix}ICSR024` : 'IT25ICSR024'}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={11}
              value={regInput}
              onChangeText={t => { setRegInput(t.toUpperCase()); setRegError(''); }}
              style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 12, color: colors.textPrimary }}
            />
            {regError ? <Text style={{ color: colors.danger }}>{regError}</Text> : null}
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12 }}>
              <Button title="Cancel" disabled={regSaving} onPress={() => setEditRegOpen(false)} />
              <Button
                title={regSaving ? 'Saving…' : 'Save'}
                disabled={regSaving || !isValidRegisterNumber(normalizeRegisterNumber(regInput), profile?.register_number?.department_code ?? undefined, profile?.register_number?.academic_year_joined ?? undefined)}
                onPress={() => {
                  const normalized = normalizeRegisterNumber(regInput);
                  setRegSaving(true); setRegError('');
                  void apiClient.post('/api/student/register-number', { register_number: normalized })
                    .then(async () => { await refreshProfile(); setEditRegOpen(false); })
                    .catch(e => setRegError(e instanceof Error ? e.message : 'Could not update register number.'))
                    .finally(() => setRegSaving(false));
                }}
              />
            </View>
          </View>
        </View>
      </Modal>

      <View style={styles.quickActions}>
        {([
          { label: 'Course registration', hint: 'Rank & swap papers', icon: 'layers-outline', path: '/(student)/register' },
          { label: 'Weekly timetable', hint: 'Full Mon–Sat grid', icon: 'time-outline', path: '/(student)/timetable' },
          { label: 'Campus sign-in', hint: 'Verify your presence', icon: 'location-outline', path: '/(student)/attendance' },
          { label: 'My courses', hint: 'Syllabus & faculty', icon: 'book-outline', path: '/(student)/courses' },
        ] as const).filter(action => !completed || (action.path !== '/(student)/attendance' && action.path !== '/(student)/register')).map((action) => (
          <TouchableOpacity key={action.label} accessibilityRole="button" accessibilityLabel={action.label}
            onPress={() => router.push(action.path as never)} activeOpacity={0.7}
            style={[styles.quickAction, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Ionicons name={action.icon} size={22} color={colors.primary} />
            <Text style={[typography.bodyMedium, { color: colors.textPrimary, marginTop: 10 }]}>{action.label}</Text>
            <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 3 }]}>{action.hint}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {error ? (
        <ErrorView
          message={error instanceof Error ? error.message : 'Could not load dashboard data.'}
          onRetry={() => freshRead(() => refetch())}
        />
      ) : null}

      {/* Quick Attendance Summary Card */}
      <Card variant="elevated" style={styles.summaryCard}>
        <Text style={[typography.h3, { color: colors.textPrimary, marginBottom: 8 }]}>
          Attendance Overview
        </Text>
        {isLoading ? (
          <SkeletonGroup>
            <Skeleton height={24} width="50%" />
            <Skeleton height={16} width="80%" style={{ marginTop: 8 }} />
          </SkeletonGroup>
        ) : (
          <View>
            <View style={styles.attendanceRow}>
              <View>
                <Text
                  style={[
                    typography.h1,
                    {
                      color:
                        (data?.attendanceSummary?.overallPercentage ?? 0) >= 75
                          ? colors.success
                          : colors.danger,
                    },
                  ]}
                >
                  {data?.attendanceSummary?.overallPercentage == null ? '—' : `${data.attendanceSummary.overallPercentage}%`}
                </Text>
                <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
                  {data?.attendanceSummary?.totalClasses ? 'Overall Attendance' : 'No marked classes yet'}
                </Text>
              </View>

              <View style={styles.badgeGroup}>
                <Badge
                  label={
                    data?.attendanceSummary?.campusSignInStatus?.morning === 'completed'
                      ? 'Morning In'
                      : data?.attendanceSummary?.campusSignInStatus?.morning === 'absent' ? 'Morning Missed' : 'Morning Pending'
                  }
                  variant={
                    data?.attendanceSummary?.campusSignInStatus?.morning === 'completed'
                      ? 'success'
                      : data?.attendanceSummary?.campusSignInStatus?.morning === 'absent' ? 'danger' : 'warning'
                  }
                />
                <Badge
                  label={
                    data?.attendanceSummary?.campusSignInStatus?.evening === 'completed'
                      ? 'Evening In'
                      : data?.attendanceSummary?.campusSignInStatus?.evening === 'absent' ? 'Evening Missed' : 'Evening Pending'
                  }
                  variant={
                    data?.attendanceSummary?.campusSignInStatus?.evening === 'completed'
                      ? 'success'
                      : data?.attendanceSummary?.campusSignInStatus?.evening === 'absent' ? 'danger' : 'neutral'
                  }
                  style={{ marginTop: 6 }}
                />
              </View>
            </View>
            {data?.attendanceSummary.overallPercentage != null ? (
              <>
                <View accessibilityRole="progressbar" accessibilityLabel="Overall attendance"
                  accessibilityValue={{ min: 0, max: 100, now: Math.max(0, Math.min(100, data.attendanceSummary.overallPercentage)) }}
                  style={[styles.progressTrack, { backgroundColor: colors.borderLight }]}>
                  <View style={{ height: '100%', borderRadius: 4, width: `${Math.max(0, Math.min(100, data.attendanceSummary.overallPercentage))}%`,
                    backgroundColor: data.attendanceSummary.overallPercentage >= 75 ? colors.success : colors.danger }} />
                </View>
                <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 8 }]}>
                  {data.attendanceSummary.totalPresent} of {data.attendanceSummary.totalClasses} classes attended · 75% target
                </Text>
              </>
            ) : null}
          </View>
        )}
      </Card>

      {/* Today's Timetable Slots */}
      <View style={styles.sectionHeader}>
        <Text style={[typography.h3, { color: colors.textPrimary }]}>
          Today's classes
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View full weekly timetable"
          onPress={() => router.push('/(student)/timetable' as never)}
          hitSlop={8}
        >
          <Text style={[typography.bodySmall, { color: colors.primary, fontWeight: '700' }]}>
            Full week →
          </Text>
        </Pressable>
      </View>

      {isLoading ? (
        <SkeletonGroup>
          <Skeleton height={64} style={{ marginVertical: 6 }} />
          <Skeleton height={64} style={{ marginVertical: 6 }} />
          <Skeleton height={64} style={{ marginVertical: 6 }} />
        </SkeletonGroup>
      ) : data?.todaySlots && data.todaySlots.length > 0 ? (
        data.todaySlots.map((slot) => (
          <Card key={slot.id} variant="outlined" style={styles.slotCard}>
            <View style={styles.slotHeader}>
              <Text style={[typography.bodyMedium, { color: colors.primary, fontWeight: '700' }]}>
                {slot.start_time} - {slot.end_time}
              </Text>
              <Badge label={slot.course_code} variant="primary" />
            </View>
            <Text style={[typography.bodyLarge, { color: colors.textPrimary, marginTop: 4 }]}>
              {slot.course_title}
            </Text>
            <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 2 }]}>
              Room: {slot.room_number || 'TBA'} • Faculty: {slot.faculty_name || 'Assigned'}
            </Text>
          </Card>
        ))
      ) : (
        <Card variant="flat" style={styles.emptyCard}>
          <Ionicons name="calendar-clear-outline" size={28} color={colors.textMuted} style={{ marginBottom: 12 }} />
          <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center' }]}>
            No scheduled classes for today.
          </Text>
        </Card>
      )}

    <ActionSheetModal
      visible={semSheetOpen}
      title="Select semester"
      onClose={() => setSemSheetOpen(false)}
    >
      {availableSemesters.map(sem => (
        <SheetOptionRow
          key={sem}
          title={`Semester ${sem}`}
          selected={sem === activeSemester}
          onPress={() => {
            setActiveSemester(sem);
            setSemSheetOpen(false);
          }}
        />
      ))}
    </ActionSheetModal>

    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  semChip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  quickActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 },
  quickAction: { flexBasis: '47%', flexGrow: 1, padding: 14, borderWidth: 1, borderRadius: 18 },
  progressTrack: { height: 8, borderRadius: 4, marginTop: 20, overflow: 'hidden' },
  welcomeSection: {
    marginBottom: 16,
  },
  summaryCard: {
    marginBottom: 20,
  },
  attendanceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  badgeGroup: {
    alignItems: 'flex-end',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 16,
    marginBottom: 8,
  },
  slotCard: {
    marginVertical: 4,
  },
  slotHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  announcementCard: {
    marginBottom: 24,
  },
  emptyCard: {
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
