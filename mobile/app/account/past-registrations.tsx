import React from 'react';
import { useAuth } from '../../src/hooks/useAuth';
import { ScreenContainer } from '../../src/components/layout/ScreenContainer';
import { PastRegistrationsWizard } from '../../src/components/native/PastRegistrationsWizard';

export default function PastRegistrationsScreen() {
  const { profile, refreshProfile } = useAuth();

  return (
    <ScreenContainer scrollable>
      <PastRegistrationsWizard
        missingSemesters={profile?.past_registration?.missing_semesters ?? []}
        onCompleted={refreshProfile}
      />
    </ScreenContainer>
  );
}
