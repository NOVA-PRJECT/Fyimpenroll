/** Only explicit authentication restrictions should navigate away from a failed request. */
export function sessionRedirect(
  status: number,
  payload: {
    must_change_password?: boolean
    consent_required?: boolean
    profile_photo_required?: boolean
    register_number_required?: boolean
    past_registration_required?: boolean
  },
) {
  if (status === 401) return '/login'
  if (status === 403 && payload.must_change_password) return '/change-password'
  if (status === 403 && payload.consent_required) return '/consent'
  if (status === 403 && payload.profile_photo_required) return '/profile-photo'
  if (status === 403 && payload.register_number_required) return '/dashboard/student/register-number'
  if (status === 403 && payload.past_registration_required) return '/dashboard/student/past-registrations'
  return null
}
