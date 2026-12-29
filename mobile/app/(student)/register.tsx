import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/hooks/useAuth';
import { useTheme } from '../../src/hooks/useTheme';
import { apiClient } from '../../src/api/client';
import { API_ENDPOINTS } from '../../src/api/endpoints';
import {
  PathwaySlotsResponseSchema,
  RegistrationBlueprintSchema,
  type RegistrationBlueprint,
  type RegistrationCourse,
  type RegistrationSlot,
} from '../../src/api/schemas/registration.schema';
import { Button } from '../../src/components/common/Button';
import { Badge } from '../../src/components/common/Badge';
import { ErrorView } from '../../src/components/common/ErrorView';
import { GroupedRow, GroupedSection } from '../../src/components/native/GroupedList';
import { StepperHeader } from '../../src/components/native/StepperHeader';
import { SlotPreferenceSheet } from '../../src/components/student/SlotPreferenceSheet';
import { SlotSwapSheet } from '../../src/components/student/SlotSwapSheet';

/**
 * Native Course Registration & Allocation Swap hub.
 * Supports:
 *  - Post-allocation confirmed courses + real-time Slot Swap bottom sheet
 *  - Pre-allocation 3-step wizard (Pathway → Ranked Preferences → Review & Submit)
 */
export default function StudentRegisterScreen() {
  const { user, profile } = useAuth();
  const { colors, typography } = useTheme();
  const queryClient = useQueryClient();

  const completed = profile?.current_semester === 11;
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [pathwayId, setPathwayId] = useState<string>('');
  const [slots, setSlots] = useState<RegistrationSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [preferences, setPreferences] = useState<Record<string, string[]>>({});
  const [activePrefSlot, setActivePrefSlot] = useState<RegistrationSlot | null>(null);
  const [prereqConfirmed, setPrereqConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedBanner, setSubmittedBanner] = useState('');
  const [swapTarget, setSwapTarget] = useState<{
    slotKey: string;
    slotLabel: string;
    currentCourseId: string | null;
  } | null>(null);

  const blueprintQuery = useQuery<RegistrationBlueprint>({
    queryKey: ['registrations', 'blueprint', user?.id],
    queryFn: () =>
      apiClient.get(API_ENDPOINTS.REG_BLUEPRINT, {
        schema: RegistrationBlueprintSchema,
      }),
    enabled: !!user?.id && !completed,
  });

  const bp = blueprintQuery.data;

  useEffect(() => {
    if (!bp) return;
    const initialPathway = bp.selectedPathwayId || bp.pathways[0]?.id || '';
    setPathwayId(prev => prev || initialPathway);
    setSlots(bp.slots ?? []);
    const prefMap: Record<string, string[]> = {};
    for (const [slotKey, entries] of Object.entries(bp.existingPreferences ?? {})) {
      prefMap[slotKey] = [...entries]
        .sort((a, b) => a.rank - b.rank)
        .map(e => e.course_id);
    }
    setPreferences(prev => (Object.keys(prev).length > 0 ? prev : prefMap));
    if (bp.submittedAt) setStep(prev => (prev === 1 ? 2 : prev));
  }, [bp]);

  const loadPathway = async (nextPathwayId: string) => {
    setPathwayId(nextPathwayId);
    setSubmitError('');
    setSubmittedBanner('');
    if (nextPathwayId === bp?.selectedPathwayId && bp.slots?.length) {
      setSlots(bp.slots);
      return;
    }
    setLoadingSlots(true);
    try {
      const res = await apiClient.get(
        `${API_ENDPOINTS.REG_PATHWAY_SLOTS}?pathway_id=${encodeURIComponent(nextPathwayId)}`,
        { schema: PathwaySlotsResponseSchema }
      );
      setSlots(res.data.slots);
      setPreferences({});
      setPrereqConfirmed(false);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not load pathway courses.');
    } finally {
      setLoadingSlots(false);
    }
  };

  const courseLookup = useMemo(() => {
    const map = new Map<string, RegistrationCourse>();
    for (const s of slots) {
      if (s.course) map.set(s.course.id, s.course);
      for (const opt of s.options ?? []) map.set(opt.id, opt);
    }
    for (const c of Object.values(bp?.allocatedCourses ?? {})) {
      map.set(c.id, c);
    }
    return map;
  }, [slots, bp?.allocatedCourses]);

  const estimatedCredits = useMemo(() => {
    let total = 0;
    for (const s of slots) {
      if (s.rule === 'FIXED' && s.course) {
        total += s.course.credits;
      } else {
        const topId = preferences[`slot_${s.slot}`]?.[0];
        if (topId) total += courseLookup.get(topId)?.credits ?? 0;
      }
    }
    return total;
  }, [slots, preferences, courseLookup]);

  const missingElectiveSlots = useMemo(
    () => slots.filter(s => s.rule !== 'FIXED' && (!preferences[`slot_${s.slot}`] || preferences[`slot_${s.slot}`].length === 0)),
    [slots, preferences]
  );

  const selectedPrereqs = useMemo(() => {
    const rows: { code: string; title: string; points: string[] }[] = [];
    for (const s of slots) {
      const ids = s.rule === 'FIXED' && s.course ? [s.course.id] : (preferences[`slot_${s.slot}`] ?? []);
      for (const id of ids) {
        const c = courseLookup.get(id);
        if (c && c.prerequisites && c.prerequisites.length > 0) {
          rows.push({ code: c.course_code, title: c.title, points: c.prerequisites });
        }
      }
    }
    return rows;
  }, [slots, preferences, courseLookup]);

  const disabledForSlot = (currentSlotNumber: number) => {
    const set = new Set<string>();
    for (const s of slots) {
      if (s.slot === currentSlotNumber) continue;
      if (s.rule === 'FIXED' && s.course) set.add(s.course.id);
      for (const id of preferences[`slot_${s.slot}`] ?? []) set.add(id);
    }
    return set;
  };

  const handleSubmit = async () => {
    if (!bp || !pathwayId) return;
    const minC = bp.minCredits ?? 20;
    const maxC = bp.maxCredits ?? 24;
    if (missingElectiveSlots.length > 0) {
      setSubmitError(`Select at least one choice for every slot (${missingElectiveSlots.length} missing).`);
      return;
    }
    if (estimatedCredits < minC || estimatedCredits > maxC) {
      setSubmitError(`Your #1 choices total ${estimatedCredits} credits (expected ${minC}–${maxC}).`);
      return;
    }
    if (selectedPrereqs.length > 0 && !prereqConfirmed) {
      setSubmitError('Confirm that you reviewed the course prerequisites before submitting.');
      return;
    }

    const formattedPrefs: Record<string, { course_id: string; rank: number }[]> = {};
    for (const s of slots) {
      const key = `slot_${s.slot}`;
      if (s.rule === 'FIXED' && s.course) {
        formattedPrefs[key] = [{ course_id: s.course.id, rank: 1 }];
      } else {
        const ids = preferences[key] ?? [];
        formattedPrefs[key] = ids.map((course_id, idx) => ({ course_id, rank: idx + 1 }));
      }
    }

    setSubmitting(true);
    setSubmitError('');
    try {
      await apiClient.post(API_ENDPOINTS.REG_SUBMIT, {
        semester: bp.student?.current_semester ?? profile?.current_semester ?? 1,
        pathway_id: pathwayId,
        preferences: formattedPrefs,
      });
      await queryClient.invalidateQueries({ queryKey: ['registrations', 'blueprint'] });
      await blueprintQuery.refetch();
      setSubmittedBanner('Preferences saved! You can update them anytime before the deadline.');
      setStep(2);
      Alert.alert('Saved', 'Your course registration preferences have been submitted.');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Submission failed. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  if (completed) {
    return (
      <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <Ionicons name="school-outline" size={44} color={colors.textMuted} />
          <Text style={[typography.h2, { color: colors.textPrimary, marginTop: 12 }]}>Programme Completed</Text>
          <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', marginTop: 6 }]}>
            Course registration is closed for Semester 11 students.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (blueprintQuery.isPending) {
    return (
      <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 12 }]}>
            Loading registration blueprint…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (blueprintQuery.isError || !bp) {
    return (
      <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
        <View style={{ padding: 20 }}>
          <ErrorView
            message={
              blueprintQuery.error instanceof Error
                ? blueprintQuery.error.message
                : 'Could not load registration details.'
            }
            onRetry={() => { void blueprintQuery.refetch(); }}
          />
        </View>
      </SafeAreaView>
    );
  }

  // Post-allocation: Confirmed enrollments + live Slot Swap bottom sheet
  if (bp.allocationCompleted) {
    const activePathway = bp.selectedPathwayId || bp.pathways[0]?.id || '';
    const semesterNum = bp.student?.current_semester ?? profile?.current_semester ?? 1;
    const allocatedList = bp.slots.length > 0
      ? bp.slots.map(s => {
          const cid = bp.existingSlots?.[`slot_${s.slot}`] ?? s.course?.id ?? null;
          const c = cid ? courseLookup.get(cid) : undefined;
          return { slot: s, courseId: cid, course: c };
        })
      : Object.entries(bp.existingSlots ?? {})
          .filter(([, cid]) => !!cid)
          .map(([k, cid]) => ({
            slot: { slot: Number(k.replace('slot_', '')), rule: 'ELECTIVE', name: `Paper ${k.replace('slot_', '')}`, options: [] } as RegistrationSlot,
            courseId: cid,
            course: cid ? courseLookup.get(cid) : undefined,
          }));

    return (
      <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.body}>
          <View style={[styles.statusBanner, { backgroundColor: colors.successLight }]}>
            <Ionicons name="checkmark-circle" size={22} color={colors.success} />
            <View style={{ flex: 1 }}>
              <Text style={[typography.bodyMedium, { color: colors.success, fontWeight: '700' }]}>
                Allocation Confirmed · {bp.totalCredits ?? 0} Credits
              </Text>
              <Text style={[typography.caption, { color: colors.success, marginTop: 2 }]}>
                {bp.slotChangesRemaining} slot change{bp.slotChangesRemaining === 1 ? '' : 's'} remaining in your rolling 27h window.
              </Text>
            </View>
          </View>

          <GroupedSection title="Your allocated papers">
            {allocatedList.map(({ slot, courseId, course }) => {
              const isFixed = slot.rule === 'FIXED';
              return (
                <GroupedRow
                  key={slot.slot}
                  icon={isFixed ? 'lock-closed-outline' : 'swap-horizontal-outline'}
                  iconBg={isFixed ? colors.borderLight : colors.successLight}
                  iconColor={isFixed ? colors.textSecondary : colors.success}
                  title={course ? `${course.course_code} · ${course.title}` : slot.name}
                  subtitle={
                    course
                      ? `${slot.name || `Slot ${slot.slot}`} · ${course.credits} cr · ${course.department_name || course.category}`
                      : `${slot.name || `Slot ${slot.slot}`} · Unassigned`
                  }
                  rightElement={
                    isFixed ? (
                      <Badge label="Fixed" variant="neutral" />
                    ) : (
                      <Badge label="Swap" variant="primary" />
                    )
                  }
                  showChevron={false}
                  onPress={
                    isFixed
                      ? undefined
                      : () =>
                          setSwapTarget({
                            slotKey: `slot_${slot.slot}`,
                            slotLabel: slot.name || `Slot ${slot.slot}`,
                            currentCourseId: courseId,
                          })
                  }
                />
              );
            })}
          </GroupedSection>
        </ScrollView>

        <SlotSwapSheet
          visible={!!swapTarget}
          semester={semesterNum}
          slotKey={swapTarget?.slotKey || ''}
          slotLabel={swapTarget?.slotLabel || ''}
          pathwayId={activePathway}
          currentCourseId={swapTarget?.currentCourseId ?? null}
          swapsRemaining={bp.slotChangesRemaining}
          onSwapped={async () => {
            await blueprintQuery.refetch();
          }}
          onClose={() => setSwapTarget(null)}
        />
      </SafeAreaView>
    );
  }

  // Pre-allocation: Native 3-step wizard
  const deadlineText = bp.deadline
    ? new Date(bp.deadline).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : 'No deadline set';
  const creditsInRange = estimatedCredits >= bp.minCredits && estimatedCredits <= bp.maxCredits;

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.metaBar}>
          <Badge label={bp.windowOpen ? 'Window Open' : 'Window Closed'} variant={bp.windowOpen ? 'success' : 'warning'} />
          <Text style={[typography.caption, { color: colors.textSecondary }]}>
            Due {deadlineText}
          </Text>
        </View>

        {submittedBanner ? (
          <View style={[styles.statusBanner, { backgroundColor: colors.successLight }]}>
            <Ionicons name="checkmark-circle" size={18} color={colors.success} />
            <Text style={[typography.bodySmall, { color: colors.success, flex: 1 }]}>{submittedBanner}</Text>
          </View>
        ) : null}

        {submitError ? (
          <View accessibilityRole="alert" style={[styles.statusBanner, { backgroundColor: colors.dangerLight }]}>
            <Ionicons name="alert-circle" size={18} color={colors.danger} />
            <Text style={[typography.bodySmall, { color: colors.danger, flex: 1 }]}>{submitError}</Text>
          </View>
        ) : null}

        {step === 1 ? (
          <>
            <StepperHeader
              step={1}
              totalSteps={3}
              title="Choose your pathway"
              subtitle="Select the academic track for this semester to see eligible subjects."
            />
            <View style={{ gap: 10 }}>
              {bp.pathways.map(p => {
                const selected = p.id === pathwayId;
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    disabled={loadingSlots}
                    onPress={() => { void loadPathway(p.id); }}
                    style={[
                      styles.pathwayCard,
                      {
                        backgroundColor: colors.card,
                        borderColor: selected ? colors.primary : colors.border,
                        borderWidth: selected ? 2 : 1,
                      },
                    ]}
                  >
                    <Ionicons
                      name={selected ? 'radio-button-on' : 'radio-button-off'}
                      size={22}
                      color={selected ? colors.primary : colors.textMuted}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.h3, { color: colors.textPrimary }]}>{p.name}</Text>
                      {p.description ? (
                        <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 4 }]}>
                          {p.description}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : step === 2 ? (
          <>
            <StepperHeader
              step={2}
              totalSteps={3}
              title="Rank your subjects"
              subtitle="Tap any elective slot to pick and rank choices (#1 is your top preference)."
            />
            {loadingSlots ? (
              <ActivityIndicator size="large" color={colors.primary} style={{ marginVertical: 32 }} />
            ) : (
              <GroupedSection title="Semester slots">
                {slots.map(slot => {
                  if (slot.rule === 'FIXED' && slot.course) {
                    return (
                      <GroupedRow
                        key={slot.slot}
                        icon="lock-closed-outline"
                        iconBg={colors.borderLight}
                        iconColor={colors.textSecondary}
                        title={slot.course.title}
                        subtitle={`${slot.name || `Slot ${slot.slot}`} · ${slot.course.course_code} · ${slot.course.credits} cr`}
                        rightElement={<Badge label="Fixed" variant="neutral" />}
                        showChevron={false}
                      />
                    );
                  }
                  const chosenIds = preferences[`slot_${slot.slot}`] ?? [];
                  const summary = chosenIds.length > 0
                    ? chosenIds
                        .map((id, i) => `#${i + 1} ${courseLookup.get(id)?.course_code || ''}`)
                        .join('  ·  ')
                    : 'Tap to rank options';
                  return (
                    <GroupedRow
                      key={slot.slot}
                      icon={chosenIds.length > 0 ? 'checkmark-circle' : 'add-circle-outline'}
                      iconBg={chosenIds.length > 0 ? colors.successLight : colors.borderLight}
                      iconColor={chosenIds.length > 0 ? colors.success : colors.warning}
                      title={slot.name || `Slot ${slot.slot}`}
                      subtitle={summary}
                      value={chosenIds.length > 0 ? `${chosenIds.length}` : undefined}
                      onPress={() => bp.windowOpen && setActivePrefSlot(slot)}
                      disabled={!bp.windowOpen}
                    />
                  );
                })}
              </GroupedSection>
            )}
          </>
        ) : (
          <>
            <StepperHeader
              step={3}
              totalSteps={3}
              title="Review & submit"
              subtitle="Confirm your #1 choices, credit total, and course prerequisites."
            />
            <GroupedSection title="Ranked choices summary">
              {slots.map(slot => {
                if (slot.rule === 'FIXED' && slot.course) {
                  return (
                    <GroupedRow
                      key={slot.slot}
                      icon="lock-closed-outline"
                      title={slot.course.course_code}
                      subtitle={`${slot.course.title} (${slot.course.credits} cr)`}
                      value="Fixed"
                      showChevron={false}
                    />
                  );
                }
                const ranked = (preferences[`slot_${slot.slot}`] ?? [])
                  .map((id, idx) => {
                    const c = courseLookup.get(id);
                    return c ? `#${idx + 1} ${c.course_code} (${c.credits} cr)` : null;
                  })
                  .filter(Boolean)
                  .join('\n');
                return (
                  <GroupedRow
                    key={slot.slot}
                    icon="list-outline"
                    title={slot.name || `Slot ${slot.slot}`}
                    subtitle={ranked || 'Not selected'}
                    showChevron={false}
                  />
                );
              })}
            </GroupedSection>

            {selectedPrereqs.length > 0 ? (
              <>
                <GroupedSection title="Prerequisite guidance">
                  {selectedPrereqs.map(item => (
                    <GroupedRow
                      key={item.code}
                      icon="information-circle-outline"
                      iconBg={colors.warningLight}
                      iconColor={colors.warning}
                      title={item.code}
                      subtitle={item.points.join(' • ')}
                      showChevron={false}
                    />
                  ))}
                </GroupedSection>
                <GroupedSection>
                  <GroupedRow
                    icon="shield-checkmark-outline"
                    title="I have reviewed all prerequisites"
                    showChevron={false}
                    rightElement={
                      <Switch
                        value={prereqConfirmed}
                        onValueChange={setPrereqConfirmed}
                        accessibilityLabel="Confirm prerequisite guidance reviewed"
                      />
                    }
                  />
                </GroupedSection>
              </>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* Sticky native thumb-zone footer with live credit meter */}
      <View style={[styles.footer, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
        {step >= 2 ? (
          <View style={styles.creditMeter}>
            <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
              #1 choice credits
            </Text>
            <Text
              style={[
                typography.bodyMedium,
                { color: creditsInRange ? colors.success : colors.warning, fontWeight: '800' },
              ]}
            >
              {estimatedCredits} / {bp.minCredits}–{bp.maxCredits} cr
            </Text>
          </View>
        ) : null}
        <View style={styles.footerButtons}>
          {step > 1 ? (
            <Button
              title="Back"
              variant="secondary"
              disabled={submitting}
              onPress={() => {
                setSubmitError('');
                setStep(step === 3 ? 2 : 1);
              }}
              style={{ flex: 0.4 }}
            />
          ) : null}
          {step === 1 ? (
            <Button
              title="Continue"
              disabled={!pathwayId || loadingSlots}
              onPress={() => setStep(2)}
              style={{ flex: 1 }}
            />
          ) : step === 2 ? (
            <Button
              title="Review"
              disabled={!bp.windowOpen || missingElectiveSlots.length > 0 || loadingSlots}
              onPress={() => {
                setSubmitError('');
                setStep(3);
              }}
              style={{ flex: 1 }}
            />
          ) : (
            <Button
              title={submitting ? 'Submitting…' : bp.submittedAt ? 'Update Preferences' : 'Submit Preferences'}
              loading={submitting}
              disabled={!bp.windowOpen || submitting || (selectedPrereqs.length > 0 && !prereqConfirmed)}
              onPress={() => { void handleSubmit(); }}
              style={{ flex: 1 }}
            />
          )}
        </View>
      </View>

      <SlotPreferenceSheet
        slot={activePrefSlot}
        rankedCourseIds={activePrefSlot ? (preferences[`slot_${activePrefSlot.slot}`] ?? []) : []}
        disabledCourseIds={activePrefSlot ? disabledForSlot(activePrefSlot.slot) : new Set()}
        onChange={ids => {
          if (!activePrefSlot) return;
          setPreferences(prev => ({ ...prev, [`slot_${activePrefSlot.slot}`]: ids }));
          setSubmitError('');
        }}
        onClose={() => setActivePrefSlot(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  body: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24 },
  metaBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  pathwayCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    padding: 16,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 10,
  },
  creditMeter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  footerButtons: {
    flexDirection: 'row',
    gap: 10,
  },
});
