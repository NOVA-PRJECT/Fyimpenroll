import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { freshRead } from '../../src/lib/data-refresh';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import {
  DirectorAttendanceSettingsResponseSchema,
  DirectorSettingsResponseSchema,
  type DirectorAttendanceSettingsResponse,
  type DirectorSettingsResponse,
} from '../../src/api/schemas/director.schema';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { Badge } from '../../src/components/common/Badge';
import { Button } from '../../src/components/common/Button';
import { Input } from '../../src/components/common/Input';
import { Skeleton, SkeletonGroup } from '../../src/components/common/Skeleton';
import { ErrorView } from '../../src/components/common/ErrorView';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';

type TabKey = 'registration' | 'gps';

export default function DirectorSettingsScreen() {
  const { user, refreshProfile } = useAuth();
  const { colors, typography } = useTheme();
  const [tab, setTab] = useState<TabKey>('registration');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // D1: Registration settings
  const [academicYear, setAcademicYear] = useState('');
  const [parity, setParity] = useState<'odd' | 'even'>('odd');
  const [deadline, setDeadline] = useState('');
  const [minCredits, setMinCredits] = useState('20');
  const [maxCredits, setMaxCredits] = useState('24');

  // D2: GPS attendance settings
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [radius, setRadius] = useState('400');
  const [morningCutoff, setMorningCutoff] = useState('09:30:00');
  const [middaySplit, setMiddaySplit] = useState('13:30:00');
  const [eveningCutoff, setEveningCutoff] = useState('15:30:00');
  const [dayEnd, setDayEnd] = useState('17:00:00');

  const regQuery = useQuery<DirectorSettingsResponse>({
    queryKey: ['director', 'settings', user?.id],
    queryFn: () =>
      apiClient.get(API_ENDPOINTS.DIRECTOR_SETTINGS, {
        schema: DirectorSettingsResponseSchema,
      }),
    enabled: !!user?.id,
  });

  const gpsQuery = useQuery<DirectorAttendanceSettingsResponse>({
    queryKey: ['director', 'attendance-settings', user?.id],
    queryFn: () =>
      apiClient.get(API_ENDPOINTS.DIRECTOR_ATTENDANCE_SETTINGS, {
        schema: DirectorAttendanceSettingsResponseSchema,
      }),
    enabled: !!user?.id,
  });

  useEffect(() => {
    const s = regQuery.data?.settings;
    if (!s) return;
    if (s.academic_year != null) setAcademicYear(String(s.academic_year));
    if (s.semester_parity === 'odd' || s.semester_parity === 'even') setParity(s.semester_parity);
    setDeadline(s.deadline || '');
    if (s.min_credits != null) setMinCredits(String(s.min_credits));
    if (s.max_credits != null) setMaxCredits(String(s.max_credits));
  }, [regQuery.data]);

  useEffect(() => {
    const s = gpsQuery.data?.settings;
    if (!s) return;
    setLat(s.center_latitude == null ? '' : String(s.center_latitude));
    setLng(s.center_longitude == null ? '' : String(s.center_longitude));
    setRadius(String(s.radius_meters));
    setMorningCutoff(s.morning_cutoff_time);
    setMiddaySplit(s.midday_split_time);
    setEveningCutoff(s.evening_cutoff_time);
    setDayEnd(s.day_end_time);
  }, [gpsQuery.data]);

  const pullRefresh = usePullToRefresh(
    async () => {
      if (tab === 'registration') await freshRead(() => regQuery.refetch());
      else await freshRead(() => gpsQuery.refetch());
    },
    regQuery.isRefetching || gpsQuery.isRefetching
  );

  const saveRegistration = async () => {
    const yearNum = Number(academicYear);
    const minC = Number(minCredits);
    const maxC = Number(maxCredits);
    if (!Number.isInteger(yearNum) || yearNum < 2024) {
      setError('Enter a valid academic year (e.g., 2026).');
      return;
    }
    if (!Number.isInteger(minC) || !Number.isInteger(maxC) || minC < 0 || maxC < minC) {
      setError('Min credits must be 0 or higher and cannot exceed max credits.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiClient.put(API_ENDPOINTS.DIRECTOR_SETTINGS, {
        academic_year: yearNum,
        semester_parity: parity,
        deadline: deadline.trim() ? deadline.trim() : null,
        min_credits: minC,
        max_credits: maxC,
      });
      await Promise.all([regQuery.refetch(), refreshProfile()]);
      Alert.alert('Saved', 'Campus registration settings updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update registration settings.');
    } finally {
      setSaving(false);
    }
  };

  const saveGps = async () => {
    const latitude = Number(lat);
    const longitude = Number(lng);
    const radiusMeters = Number(radius);
    if (!lat.trim() || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      setError('Latitude must be between -90 and 90.');
      return;
    }
    if (!lng.trim() || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      setError('Longitude must be between -180 and 180.');
      return;
    }
    if (!Number.isInteger(radiusMeters) || radiusMeters <= 0) {
      setError('Radius must be a positive whole number of meters.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiClient.put(API_ENDPOINTS.DIRECTOR_ATTENDANCE_SETTINGS, {
        center_latitude: latitude,
        center_longitude: longitude,
        radius_meters: radiusMeters,
        morning_cutoff_time: morningCutoff.trim(),
        midday_split_time: middaySplit.trim(),
        evening_cutoff_time: eveningCutoff.trim(),
        day_end_time: dayEnd.trim(),
      });
      await gpsQuery.refetch();
      Alert.alert('Saved', 'GPS geofence and check-in timings updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update GPS settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenContainer
      scrollable
      refreshing={pullRefresh.refreshing}
      refreshDisabled={pullRefresh.refreshDisabled}
      onRefresh={pullRefresh.onRefresh}
    >
      <View style={styles.headerRow}>
        <Text style={[typography.h2, { color: colors.textPrimary, flex: 1 }]}>
          {regQuery.data?.campusName || gpsQuery.data?.campus_name || 'Campus'}
        </Text>
        {regQuery.data?.setup_status ? (
          <Badge
            label={regQuery.data.is_ready ? 'Ready' : 'Setup needed'}
            variant={regQuery.data.is_ready ? 'success' : 'warning'}
          />
        ) : null}
      </View>

      <View style={[styles.segmented, { backgroundColor: colors.borderLight }]}>
        {[
          { key: 'registration' as const, label: 'Registration' },
          { key: 'gps' as const, label: 'GPS & Timings' },
        ].map(item => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => { setTab(item.key); setError(''); }}
              style={[
                styles.segment,
                active && { backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth },
              ]}
            >
              <Text style={[typography.bodySmall, { color: active ? colors.textPrimary : colors.textSecondary, fontWeight: active ? '700' : '500' }]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {error ? (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
          <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
        </View>
      ) : null}

      {tab === 'registration' ? (
        regQuery.isError ? (
          <ErrorView message={regQuery.error.message} onRetry={() => freshRead(() => regQuery.refetch())} />
        ) : regQuery.isLoading ? (
          <SkeletonGroup>
            <Skeleton height={56} style={{ marginVertical: 6 }} />
            <Skeleton height={56} style={{ marginVertical: 6 }} />
          </SkeletonGroup>
        ) : (
          <>
            <GroupedSection title="Term configuration">
              <View style={{ padding: 14 }}>
                <Input
                  label="Academic year"
                  placeholder="2026"
                  value={academicYear}
                  onChangeText={t => { setAcademicYear(t.replace(/[^\d]/g, '')); setError(''); }}
                  keyboardType="number-pad"
                />
                <Text style={[typography.bodySmall, { color: colors.textSecondary, marginBottom: 8 }]}>
                  Semester parity
                </Text>
                <View style={styles.parityRow}>
                  {(['odd', 'even'] as const).map(p => {
                    const active = parity === p;
                    return (
                      <Pressable
                        key={p}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        onPress={() => setParity(p)}
                        style={[
                          styles.parityBtn,
                          {
                            backgroundColor: active ? colors.primaryDark : colors.surface,
                            borderColor: active ? colors.primaryDark : colors.border,
                          },
                        ]}
                      >
                        <Text style={[typography.bodySmall, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                          {p === 'odd' ? 'Odd (1, 3, 5, 7, 9)' : 'Even (2, 4, 6, 8, 10)'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </GroupedSection>

            <GroupedSection title="Registration window & credits">
              <View style={{ padding: 14 }}>
                <Input
                  label="Deadline (ISO 8601, leave blank to clear)"
                  placeholder="2026-12-31T23:59:00+05:30"
                  value={deadline}
                  onChangeText={t => { setDeadline(t); setError(''); }}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {deadline ? (
                  <Button
                    title="Clear deadline"
                    variant="secondary"
                    onPress={() => setDeadline('')}
                    style={{ minHeight: 38, marginTop: -6, marginBottom: 14 }}
                  />
                ) : null}
                <View style={styles.row2}>
                  <View style={{ flex: 1 }}>
                    <Input
                      label="Min credits"
                      value={minCredits}
                      onChangeText={t => setMinCredits(t.replace(/[^\d]/g, ''))}
                      keyboardType="number-pad"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Input
                      label="Max credits"
                      value={maxCredits}
                      onChangeText={t => setMaxCredits(t.replace(/[^\d]/g, ''))}
                      keyboardType="number-pad"
                    />
                  </View>
                </View>
              </View>
            </GroupedSection>

            <Button
              title={saving ? 'Saving…' : 'Save registration settings'}
              loading={saving}
              onPress={() => { void saveRegistration(); }}
            />
          </>
        )
      ) : gpsQuery.isError ? (
        <ErrorView message={gpsQuery.error.message} onRetry={() => freshRead(() => gpsQuery.refetch())} />
      ) : gpsQuery.isLoading ? (
        <SkeletonGroup>
          <Skeleton height={56} style={{ marginVertical: 6 }} />
          <Skeleton height={56} style={{ marginVertical: 6 }} />
        </SkeletonGroup>
      ) : (
        <>
          {gpsQuery.data?.setup_error ? (
            <GroupedSection>
              <GroupedRow
                icon="warning-outline"
                iconBg={colors.warningLight}
                iconColor={colors.warning}
                title="Setup warning"
                subtitle={gpsQuery.data.setup_error}
                showChevron={false}
              />
            </GroupedSection>
          ) : null}

          <GroupedSection title="Campus geofence">
            <View style={{ padding: 14 }}>
              <View style={styles.row2}>
                <View style={{ flex: 1 }}>
                  <Input
                    label="Latitude"
                    placeholder="11.2588"
                    value={lat}
                    onChangeText={t => { setLat(t); setError(''); }}
                    keyboardType="numeric"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Input
                    label="Longitude"
                    placeholder="75.7804"
                    value={lng}
                    onChangeText={t => { setLng(t); setError(''); }}
                    keyboardType="numeric"
                  />
                </View>
              </View>
              <Input
                label="Radius (meters)"
                placeholder="400"
                value={radius}
                onChangeText={t => setRadius(t.replace(/[^\d]/g, ''))}
                keyboardType="number-pad"
              />
            </View>
          </GroupedSection>

          <GroupedSection
            title="Check-in timings (24-hour IST)"
            footer="Must be strictly ordered: Morning cutoff < Midday split < Evening cutoff < Day end."
          >
            <View style={{ padding: 14 }}>
              <View style={styles.row2}>
                <View style={{ flex: 1 }}>
                  <Input label="Morning cutoff" value={morningCutoff} onChangeText={setMorningCutoff} placeholder="09:30:00" />
                </View>
                <View style={{ flex: 1 }}>
                  <Input label="Midday split" value={middaySplit} onChangeText={setMiddaySplit} placeholder="13:30:00" />
                </View>
              </View>
              <View style={styles.row2}>
                <View style={{ flex: 1 }}>
                  <Input label="Evening cutoff" value={eveningCutoff} onChangeText={setEveningCutoff} placeholder="15:30:00" />
                </View>
                <View style={{ flex: 1 }}>
                  <Input label="Day end" value={dayEnd} onChangeText={setDayEnd} placeholder="17:00:00" />
                </View>
              </View>
            </View>
          </GroupedSection>

          <Button
            title={saving ? 'Saving…' : 'Save GPS & timings'}
            loading={saving}
            onPress={() => { void saveGps(); }}
          />
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  segmented: { flexDirection: 'row', borderRadius: 12, padding: 3, marginBottom: 16 },
  segment: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  errorBox: { borderRadius: 12, padding: 12, marginBottom: 14 },
  parityRow: { flexDirection: 'row', gap: 8, marginBottom: 6 },
  parityBtn: { flex: 1, borderWidth: 1, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 8, alignItems: 'center' },
  row2: { flexDirection: 'row', gap: 10 },
});
