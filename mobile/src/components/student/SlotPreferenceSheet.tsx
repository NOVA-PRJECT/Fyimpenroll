import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { RegistrationCourse, RegistrationSlot } from '../../api/schemas/registration.schema';
import { useTheme } from '../../hooks/useTheme';
import { Input } from '../common/Input';
import { Button } from '../common/Button';
import { ActionSheetModal } from '../native/ActionSheetModal';

interface SlotPreferenceSheetProps {
  slot: RegistrationSlot | null;
  rankedCourseIds: string[];
  disabledCourseIds: Set<string>;
  onChange: (nextIds: string[]) => void;
  onClose: () => void;
}

/**
 * Native slide-up sheet for building ranked elective preferences with tactile
 * up/down reordering and prerequisite point preview.
 */
export const SlotPreferenceSheet: React.FC<SlotPreferenceSheetProps> = ({
  slot,
  rankedCourseIds,
  disabledCourseIds,
  onChange,
  onClose,
}) => {
  const { colors, typography } = useTheme();
  const [search, setSearch] = useState('');

  const courseById = useMemo(() => {
    const map = new Map<string, RegistrationCourse>();
    for (const c of slot?.options ?? []) map.set(c.id, c);
    return map;
  }, [slot]);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const options = slot?.options ?? [];
    if (!q) return options;
    return options.filter(
      c =>
        c.course_code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        (c.department_name || '').toLowerCase().includes(q)
    );
  }, [slot, search]);

  const toggleCourse = (courseId: string) => {
    if (rankedCourseIds.includes(courseId)) {
      onChange(rankedCourseIds.filter(id => id !== courseId));
    } else if (!disabledCourseIds.has(courseId)) {
      onChange([...rankedCourseIds, courseId]);
    }
  };

  const moveRank = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= rankedCourseIds.length) return;
    const next = [...rankedCourseIds];
    const tmp = next[index];
    next[index] = next[target];
    next[target] = tmp;
    onChange(next);
  };

  return (
    <ActionSheetModal
      visible={!!slot}
      title={slot?.name || `Slot ${slot?.slot ?? ''}`}
      subtitle="Tap courses to rank them (#1 is your top choice)"
      onClose={() => {
        setSearch('');
        onClose();
      }}
      footer={
        <Button
          title={`Done (${rankedCourseIds.length} ranked)`}
          onPress={() => {
            setSearch('');
            onClose();
          }}
        />
      }
    >
      {rankedCourseIds.length > 0 ? (
        <View style={[styles.rankedBox, { backgroundColor: colors.card, borderColor: colors.primary }]}>
          <Text style={[typography.caption, { color: colors.primary, fontWeight: '700', letterSpacing: 0.7, marginBottom: 8 }]}>
            YOUR RANKED ORDER
          </Text>
          {rankedCourseIds.map((id, idx) => {
            const c = courseById.get(id);
            if (!c) return null;
            return (
              <View
                key={id}
                style={[styles.rankedRow, { borderTopColor: colors.borderLight, borderTopWidth: idx > 0 ? StyleSheet.hairlineWidth : 0 }]}
              >
                <View style={[styles.rankPill, { backgroundColor: colors.primaryDark }]}>
                  <Text style={styles.rankText}>#{idx + 1}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[typography.bodySmall, { color: colors.textPrimary, fontWeight: '700' }]} numberOfLines={1}>
                    {c.course_code} · {c.title}
                  </Text>
                  <Text style={[typography.caption, { color: colors.textSecondary }]}>
                    {c.credits} cr · {c.department_name || c.category}
                  </Text>
                </View>
                <View style={styles.controls}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${c.course_code} up`}
                    disabled={idx === 0}
                    onPress={() => moveRank(idx, -1)}
                    hitSlop={6}
                    style={[styles.iconBtn, { opacity: idx === 0 ? 0.3 : 1 }]}
                  >
                    <Ionicons name="arrow-up" size={18} color={colors.textPrimary} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${c.course_code} down`}
                    disabled={idx === rankedCourseIds.length - 1}
                    onPress={() => moveRank(idx, 1)}
                    hitSlop={6}
                    style={[styles.iconBtn, { opacity: idx === rankedCourseIds.length - 1 ? 0.3 : 1 }]}
                  >
                    <Ionicons name="arrow-down" size={18} color={colors.textPrimary} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${c.course_code}`}
                    onPress={() => toggleCourse(id)}
                    hitSlop={6}
                    style={styles.iconBtn}
                  >
                    <Ionicons name="close-circle" size={18} color={colors.danger} />
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      <Input
        placeholder="Search code, title, or department"
        value={search}
        onChangeText={setSearch}
        leftIcon="search-outline"
        autoCapitalize="none"
        autoCorrect={false}
      />

      {filteredOptions.map(course => {
        const rankIdx = rankedCourseIds.indexOf(course.id);
        const isSelected = rankIdx >= 0;
        const usedElsewhere = !isSelected && disabledCourseIds.has(course.id);
        return (
          <Pressable
            key={course.id}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected, disabled: usedElsewhere }}
            disabled={usedElsewhere}
            onPress={() => toggleCourse(course.id)}
            style={({ pressed }) => [
              styles.option,
              {
                borderColor: isSelected ? colors.primary : colors.border,
                backgroundColor: isSelected
                  ? colors.borderLight
                  : pressed
                  ? colors.borderLight
                  : colors.card,
                opacity: usedElsewhere ? 0.5 : 1,
              },
            ]}
          >
            <View style={{ flex: 1 }}>
              <View style={styles.optionTop}>
                <Text style={[typography.bodySmall, { color: colors.primary, fontWeight: '700' }]}>
                  {course.course_code}
                </Text>
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  {course.credits} cr · {course.category || 'Elective'}
                </Text>
              </View>
              <Text style={[typography.bodyMedium, { color: colors.textPrimary, marginTop: 2 }]}>
                {course.title}
              </Text>
              <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                {course.department_name || 'Department'}
                {usedElsewhere ? ' · Already chosen in another slot' : ''}
              </Text>
              {course.prerequisites && course.prerequisites.length > 0 ? (
                <Text style={[typography.caption, { color: colors.warning, marginTop: 4 }]}>
                  Prerequisite: {course.prerequisites[0]}
                  {course.prerequisites.length > 1 ? ` (+${course.prerequisites.length - 1} more)` : ''}
                </Text>
              ) : null}
            </View>
            <View style={styles.checkCol}>
              {isSelected ? (
                <View style={[styles.rankPill, { backgroundColor: colors.primaryDark }]}>
                  <Text style={styles.rankText}>#{rankIdx + 1}</Text>
                </View>
              ) : (
                <Ionicons
                  name={usedElsewhere ? 'ban-outline' : 'add-circle-outline'}
                  size={24}
                  color={colors.textMuted}
                />
              )}
            </View>
          </Pressable>
        );
      })}

      {filteredOptions.length === 0 ? (
        <Text style={[typography.bodySmall, { color: colors.textSecondary, textAlign: 'center', paddingVertical: 20 }]}>
          No matching courses available for this slot.
        </Text>
      ) : null}
    </ActionSheetModal>
  );
};

const styles = StyleSheet.create({
  rankedBox: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    marginBottom: 14,
  },
  rankedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    gap: 10,
  },
  rankPill: {
    minWidth: 32,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  iconBtn: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  optionTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  checkCol: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
