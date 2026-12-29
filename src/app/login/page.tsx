import { buildTitle, versionLabel } from '@/lib/version'
import { RETURN_PARAM, safeReturnPath } from '@/lib/return-path'
import { ThemeSwitch } from '@/components/ui'
import AppLogo from '@/components/layout/AppLogo'
import LoginForm from '@/components/layout/LoginForm'

export default async function LoginPage(props: PageProps<'/login'>) {
  const back = safeReturnPath((await props.searchParams)[RETURN_PARAM])
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo">
          <AppLogo className="auth-logo-icon" />
          <div>
            <div className="auth-logo-name">Neev CMS</div>
            <div className="auth-logo-sub">Property Management System</div>
          </div>
        </div>

        <h1 className="auth-title">Welcome back</h1>
        <p className="auth-subtitle">{back ? 'Sign in to open the page you asked for' : 'Sign in to your account to continue'}</p>

        <LoginForm goTo={back ?? '/dashboard'} />
        <div className="auth-theme"><ThemeSwitch /></div>
        <div title={buildTitle()} className="mt-5 text-center text-xs text-muted">{versionLabel()}</div>
      </div>
    </div>
  )
}
