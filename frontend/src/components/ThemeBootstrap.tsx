import { THEME_INIT_SCRIPT } from '@/core/theme/preferences'

// The content is a static application constant, independent of user input.
export default function ThemeBootstrap({ nonce }: { nonce?: string }) {
  return <script id="portal-theme-init" nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
}
