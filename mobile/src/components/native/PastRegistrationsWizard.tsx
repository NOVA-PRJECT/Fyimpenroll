import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../api/client';
import { API_ENDPOINTS } from '../../api/endpoints';
import {
  PastRegBlueprintSchema,
  type PastRegBlueprint,
  type PastRegSlot,
} from '../../api/schemas/auth.schema';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../common/Button';
import { Input } from '../common/Input';
import { ErrorView } from '../common/ErrorView';
import { GroupedRow, GroupedSection } from './GroupedList';
import { ActionSheetModal, SheetOptionRow } from './ActionSheetModal';

interface PastRegistrationsWizardProps {
  missingSemesters: number[];
  onCompleted: () => Promise<void> | void;
}

/**
 * Touch-first native wizard for recording missing past semester registrations.
 * Uses horizontal semester pills, grouped slot rows, and bottom-sheet pickers.
 */
export const PastRegistrationsWizard: React.FC<PastRegistrationsWizardProps> = ({
  missingSemesters,
  onCompleted,
}) => {
  const { colors, typography } = useTheme();
  const [selectedSem, setSelectedSem] = useState<number>(missingSemesters[0] ?? 1);
  const [pathwayId, setPathwayId] = useState<string>('');
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [pathwaySheetOpen, setPathwaySheetOpen] = useState(false);
  const [activeSlot, setActiveSlot] = useState<PastRegSlot | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!missingSemesters.includes(selectedSem) && missingSemesters.length > 0) {
      setSelectedSem(missingSemesters[0]);
    }
  }, [missingSemesters, selectedSem]);

  const blueprintQuery = useQuery<PastRegBlueprint>({
    queryKey: ['past-registrations', 'blueprint', selectedSem],
    queryFn: () =>
      apiClient.get(`${API_ENDPOINTS.PAST_REG_BLUEPRINT}?semester=${selectedSem}`, {
        schema: PastRegBlueprintSchema,
      }),
    enabled: missingSemesters.includes(selectedSem),
  });

  useEffect(() => {
    const first = blueprintQuery.data?.pathways[0];
    if (first && !blueprintQuery.data?.pathways.some(p => p.id === pathwayId)) {
      setPathwayId(first.id);
      setSelections({});
      setConfirmed(false);
    }
  }, [blueprintQuery.data, pathwayId]);

  const activePathway = useMemo(
    () => blueprintQuery.data?.pathways.find(p => p.id === pathwayId) ?? null,
    [blueprintQuery.data, pathwayId]
  );

  const requiredMissing = useMemo(() => {
    if (!activePathway) return [];
    return activePathway.slots.filter(s => s.required && !selections[`slot_${s.slot}`]);
  }, [activePathway, selections]);

  const filteredCourses = useMemo(() => {
    if (!activeSlot) return [];
    const q = search.trim().toLowerCase();
    if (!q) return activeSlot.courses;
    return activeSlot.courses.filter(
      c =>
        c.course_code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.department_name.toLowerCase().includes(q)
    );
  }, [activeSlot, search]);

  const handleSubmit = async () => {
    if (!activePathway || requiredMissing.length > 0 || !confirmed) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      await apiClient.post(API_ENDPOINTS.PAST_REG_SUBMIT, {
        semester: selectedSem,
        pathway_id: activePathway.id,
        slots: selections,
        note: note.trim(),
        confirmed: true,
      });
      setSelections({});
      setNote('');
      setConfirmed(false);
      await onCompleted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not save past registration.');
    } finally {
      setSubmitting(false);
    }
  };

  if (missingSemesters.length === 0) {
    return (
      <View style={styles.empty}>
        <Ionicons name="checkmark-circle" size={48} color={colors.success} />
        <Text style={[typography.h2, { color: colors.textPrimary, marginTop: 12 }]}>
          All records complete
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center', marginTop: 6 }]}>
          You have no missing past semester registrations.
        </Text>
      </View>
    );
  }

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {missingSemesters.map(sem => {
          const active = sem === selectedSem;
          return (
            <Pressable
              key={sem}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => {
                setSelectedSem(sem);
                setPathwayId('');
                setSelections({});
                setConfirmed(false);
                setSubmitError('');
              }}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.primaryDark : colors.card,
                  borderColor: active ? colors.primaryDark : colors.border,
                },
              ]}
            >
              <Text style={[typography.bodySmall, { color: active ? '#FFFFFF' : colors.textPrimary, fontWeight: '700' }]}>
                Semester {sem}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {blueprintQuery.isPending ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 10 }]}>
            Loading Semester {selectedSem} papers…
          </Text>
        </View>
      ) : blueprintQuery.isError ? (
        <ErrorView
          message={blueprintQuery.error instanceof Error ? blueprintQuery.error.message : 'Could not load curriculum.'}
          onRetry={() => { void blueprintQuery.refetch(); }}
        />
      ) : (
        <>
          <GroupedSection title="Pathway">
            <GroupedRow
              icon="git-branch-outline"
              title={activePathway?.name || 'Choose pathway'}
              subtitle="Tap to switch academic pathway"
              onPress={() => setPathwaySheetOpen(true)}
            />
          </GroupedSection>

          {activePathway ? (
            <GroupedSection
              title="Select courses"
              footer={
                requiredMissing.length > 0
                  ? `${requiredMissing.length} required slot${requiredMissing.length === 1 ? '' : 's'} remaining.`
                  : 'All required slots selected.'
              }
            >
              {activePathway.slots.map(slot => {
                const chosenId = selections[`slot_${slot.slot}`];
                const chosen = slot.courses.find(c => c.id === chosenId);
                return (
                  <GroupedRow
                    key={slot.slot}
                    icon={chosen ? 'checkmark-circle' : slot.required ? 'ellipse-outline' : 'add-circle-outline'}
                    iconBg={chosen ? colors.successLight : colors.borderLight}
                    iconColor={chosen ? colors.success : slot.required ? colors.warning : colors.textSecondary}
                    title={slot.name}
                    subtitle={
                      chosen
                        ? `${chosen.course_code} · ${chosen.title} (${chosen.credits} cr)`
                        : slot.required
                        ? 'Required — tap to choose'
                        : 'Optional — tap to choose'
                    }
                    onPress={() => {
                      setSearch('');
                      setActiveSlot(slot);
                    }}
                  />
                );
              })}
            </GroupedSection>
          ) : null}

          <Input
            label="Optional note"
            placeholder="Any clarification for your department"
            value={note}
            onChangeText={setNote}
            maxLength={500}
            multiline
          />

          <GroupedSection>
            <GroupedRow
              icon="shield-checkmark-outline"
              title="I confirm these papers are accurate"
              subtitle={`Semester ${selectedSem} permanent record`}
              showChevron={false}
              rightElement={
                <Switch
                  value={confirmed}
                  onValueChange={setConfirmed}
                  accessibilityLabel="Confirm past registration selections"
                />
              }
            />
          </GroupedSection>

          {submitError ? (
            <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
              <Text style={[typography.bodySmall, { color: colors.danger }]}>{submitError}</Text>
            </View>
          ) : null}

          <Button
            title={submitting ? 'Submitting…' : `Submit Semester ${selectedSem}`}
            loading={submitting}
            disabled={!activePathway || requiredMissing.length > 0 || !confirmed || submitting}
            onPress={() => { void handleSubmit(); }}
          />
        </>
      )}

      <ActionSheetModal
        visible={pathwaySheetOpen}
        title="Choose pathway"
        onClose={() => setPathwaySheetOpen(false)}
      >
        {(blueprintQuery.data?.pathways ?? []).map(p => (
          <SheetOptionRow
            key={p.id}
            title={p.name}
            subtitle={`${p.slots.length} paper slot${p.slots.length === 1 ? '' : 's'}`}
            selected={p.id === pathwayId}
            onPress={() => {
              if (p.id !== pathwayId) {
                setPathwayId(p.id);
                setSelections({});
                setConfirmed(false);
              }
              setPathwaySheetOpen(false);
            }}
          />
        ))}
      </ActionSheetModal>

      <ActionSheetModal
        visible={!!activeSlot}
        title={activeSlot?.name || 'Choose paper'}
        subtitle={activeSlot?.required ? 'Required slot' : 'Optional slot'}
        onClose={() => setActiveSlot(null)}
      >
        <Input
          placeholder="Search code, title, or department"
          value={search}
          onChangeText={setSearch}
          leftIcon="search-outline"
          autoCapitalize="none"
          autoCorrect={false}
        />
        {activeSlot && !activeSlot.required && selections[`slot_${activeSlot.slot}`] ? (
          <SheetOptionRow
            icon="close-circle-outline"
            title="Clear optional selection"
            destructive
            onPress={() => {
              const next = { ...selections };
              delete next[`slot_${activeSlot.slot}`];
              setSelections(next);
              setActiveSlot(null);
            }}
          />
        ) : null}
        {filteredCourses.map(course => {
          const alreadyUsed = Object.entries(selections).some(
            ([key, val]) => key !== `slot_${activeSlot?.slot}` && val === course.id
          );
          return (
            <SheetOptionRow
              key={course.id}
              title={course.title}
              subtitle={`${course.course_code} · ${course.department_name || course.category}${alreadyUsed ? ' · Already chosen' : ''}`}
              meta={`${course.credits} cr`}
              selected={selections[`slot_${activeSlot?.slot}`] === course.id}
              onPress={() => {
                if (alreadyUsed) return;
                setSelections(prev => ({ ...prev, [`slot_${activeSlot!.slot}`]: course.id }));
                setActiveSlot(null);
              }}
            />
          );
        })}
        {filteredCourses.length === 0 ? (
          <Text style={[typography.bodySmall, { color: colors.textSecondary, textAlign: 'center', paddingVertical: 16 }]}>
            No matching courses found.
          </Text>
        ) : null}
      </ActionSheetModal>
    </View>
  );
};

const styles = StyleSheet.create({
  chips: {
    gap: 8,
    paddingBottom: 16,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  loading: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  empty: {
    alignItems: 'center',
    paddingVertical: 40,
    paddingHorizontal: 16,
  },
  errorBox: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
});
