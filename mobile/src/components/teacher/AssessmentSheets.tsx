import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import type { AssessmentAiResponse, AssessmentStudent } from '../../api/schemas/faculty.schema';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../common/Button';
import { Input } from '../common/Input';
import { ActionSheetModal } from '../native/ActionSheetModal';
import { GroupedRow, GroupedSection } from '../native/GroupedList';

export interface EditableComponent {
  id: string;
  name: string;
  type: string;
  maximum_marks: number;
  revision: number | null;
  deleted: boolean;
}

const COMPONENT_TYPES = ['Internal', 'Assignment', 'Seminar', 'Lab', 'Quiz', 'Viva'];

export function createUuidV4(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface ComponentManagerSheetProps {
  visible: boolean;
  components: EditableComponent[];
  onSaveComponent: (comp: EditableComponent) => void;
  onDeleteComponent: (id: string) => void;
  onClose: () => void;
}

export const ComponentManagerSheet: React.FC<ComponentManagerSheetProps> = ({
  visible,
  components,
  onSaveComponent,
  onDeleteComponent,
  onClose,
}) => {
  const { colors, typography } = useTheme();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState('Internal');
  const [maxMarks, setMaxMarks] = useState('20');
  const [error, setError] = useState('');

  const active = components.filter(c => !c.deleted);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setType('Internal');
    setMaxMarks('20');
    setError('');
  };

  const startEdit = (comp: EditableComponent) => {
    setEditingId(comp.id);
    setName(comp.name);
    setType(comp.type);
    setMaxMarks(String(comp.maximum_marks));
    setError('');
  };

  const handleSave = () => {
    const trimmed = name.trim();
    const maxNum = Number(maxMarks);
    if (!trimmed) {
      setError('Enter a component name.');
      return;
    }
    if (!Number.isInteger(maxNum) || maxNum <= 0 || maxNum > 999999) {
      setError('Maximum marks must be a positive whole number.');
      return;
    }
    const duplicate = active.some(
      c => c.id !== editingId && c.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setError('A component with this name already exists.');
      return;
    }
    const existing = editingId ? components.find(c => c.id === editingId) : undefined;
    onSaveComponent({
      id: editingId ?? createUuidV4(),
      name: trimmed,
      type: type.trim() || 'Internal',
      maximum_marks: maxNum,
      revision: existing?.revision ?? null,
      deleted: false,
    });
    resetForm();
  };

  const confirmDelete = (comp: EditableComponent) => {
    Alert.alert(
      'Remove component?',
      `Removing "${comp.name}" deletes all marks in this column when you tap Save Changes.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            onDeleteComponent(comp.id);
            if (editingId === comp.id) resetForm();
          },
        },
      ]
    );
  };

  return (
    <ActionSheetModal
      visible={visible}
      title="Assessment components"
      subtitle="Add, rename, or remove columns — tap Save Changes on the mark book to commit"
      onClose={() => {
        resetForm();
        onClose();
      }}
    >
      {active.length > 0 ? (
        <GroupedSection title="Current columns">
          {active.map(comp => (
            <GroupedRow
              key={comp.id}
              icon="create-outline"
              title={comp.name}
              subtitle={`${comp.type} · Max ${comp.maximum_marks}`}
              onPress={() => startEdit(comp)}
              rightElement={
                <Button
                  title="Remove"
                  variant="danger"
                  onPress={() => confirmDelete(comp)}
                  style={{ paddingHorizontal: 10, paddingVertical: 6, minHeight: 34 }}
                  textStyle={{ fontSize: 12 }}
                />
              }
            />
          ))}
        </GroupedSection>
      ) : null}

      <GroupedSection title={editingId ? 'Edit component' : 'Add component'}>
        <View style={{ padding: 12 }}>
          {error ? (
            <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
              <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
            </View>
          ) : null}
          <Input
            label="Component name"
            placeholder="e.g., Internal Test 1"
            value={name}
            onChangeText={t => { setName(t); setError(''); }}
          />
          <Input
            label="Type"
            placeholder={COMPONENT_TYPES.join(', ')}
            value={type}
            onChangeText={setType}
          />
          <Input
            label="Maximum marks"
            placeholder="20"
            value={maxMarks}
            onChangeText={t => { setMaxMarks(t.replace(/[^\d]/g, '')); setError(''); }}
            keyboardType="number-pad"
          />
          <View style={styles.rowBtns}>
            {editingId ? (
              <Button title="Cancel" variant="secondary" onPress={resetForm} style={{ flex: 0.45 }} />
            ) : null}
            <Button
              title={editingId ? 'Apply edit' : 'Add component'}
              onPress={handleSave}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </GroupedSection>
    </ActionSheetModal>
  );
};

interface StudentScoreSheetProps {
  student: AssessmentStudent | null;
  components: EditableComponent[];
  values: Record<string, number | null>;
  onSave: (studentId: string, updates: Record<string, number | null>) => void;
  onClose: () => void;
}

export const StudentScoreSheet: React.FC<StudentScoreSheetProps> = ({
  student,
  components,
  values,
  onSave,
  onClose,
}) => {
  const { colors, typography } = useTheme();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (!student) return;
    const init: Record<string, string> = {};
    for (const c of components) {
      if (c.deleted) continue;
      const v = values[c.id];
      init[c.id] = v == null ? '' : String(v);
    }
    setDrafts(init);
    setError('');
  }, [student, components, values]);

  const active = components.filter(c => !c.deleted);

  const handleApply = () => {
    if (!student) return;
    const parsed: Record<string, number | null> = {};
    for (const c of active) {
      const raw = (drafts[c.id] ?? '').trim();
      if (!raw) {
        parsed[c.id] = null;
        continue;
      }
      const num = Number(raw);
      if (!Number.isInteger(num) || num < 0 || num > c.maximum_marks) {
        setError(`${c.name}: enter a whole number from 0 to ${c.maximum_marks}.`);
        return;
      }
      parsed[c.id] = num;
    }
    onSave(student.id, parsed);
    onClose();
  };

  return (
    <ActionSheetModal
      visible={!!student}
      title={student?.full_name || 'Student marks'}
      subtitle={student?.register_number ? `Reg: ${student.register_number}` : student?.department}
      onClose={onClose}
      footer={<Button title="Apply scores" onPress={handleApply} />}
    >
      {error ? (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
          <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
        </View>
      ) : null}
      {active.map(comp => (
        <Input
          key={comp.id}
          label={`${comp.name} (0–${comp.maximum_marks})`}
          placeholder="Leave blank if unmarked"
          value={drafts[comp.id] ?? ''}
          onChangeText={t => {
            setDrafts(prev => ({ ...prev, [comp.id]: t.replace(/[^\d]/g, '') }));
            setError('');
          }}
          keyboardType="number-pad"
        />
      ))}
    </ActionSheetModal>
  );
};

interface AiPlanSheetProps {
  visible: boolean;
  loading: boolean;
  result: AssessmentAiResponse | null;
  error: string;
  onGenerate: (prompt: string) => void;
  onClose: () => void;
}

export const AiPlanSheet: React.FC<AiPlanSheetProps> = ({
  visible,
  loading,
  result,
  error,
  onGenerate,
  onClose,
}) => {
  const { colors, typography } = useTheme();
  const [prompt, setPrompt] = useState('');

  return (
    <ActionSheetModal
      visible={visible}
      title="AI score calculator"
      subtitle="Describe how to combine your components — server calculates all totals"
      onClose={() => !loading && onClose()}
      footer={
        <Button
          title={loading ? 'Generating…' : 'Calculate'}
          loading={loading}
          disabled={loading || prompt.trim().length < 5}
          onPress={() => onGenerate(prompt.trim())}
        />
      }
    >
      {error ? (
        <View accessibilityRole="alert" style={[styles.errorBox, { backgroundColor: colors.dangerLight }]}>
          <Text style={[typography.bodySmall, { color: colors.danger }]}>{error}</Text>
        </View>
      ) : null}
      <Input
        label="Instructions"
        placeholder="e.g., Best 1 of Test 1 and Test 2 weighted to 15, plus Assignment out of 5"
        value={prompt}
        onChangeText={setPrompt}
        multiline
        maxLength={1500}
      />
      {loading ? <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 12 }} /> : null}
      {result ? (
        <GroupedSection title="Summary">
          {result.explanation || result.aiExplanation ? (
            <View style={{ padding: 14 }}>
              <Text style={[typography.bodySmall, { color: colors.textSecondary, lineHeight: 20 }]}>
                {result.explanation || result.aiExplanation}
              </Text>
            </View>
          ) : null}
          {result.results.slice(0, 50).map((row, idx) => (
            <GroupedRow
              key={row.student_id || idx}
              title={row.name || `Student ${idx + 1}`}
              subtitle={row.register_number || undefined}
              value={row.total != null ? String(row.total) : '—'}
              showChevron={false}
            />
          ))}
        </GroupedSection>
      ) : null}
    </ActionSheetModal>
  );
};

const styles = StyleSheet.create({
  errorBox: { borderRadius: 12, padding: 12, marginBottom: 12 },
  rowBtns: { flexDirection: 'row', gap: 10 },
});
