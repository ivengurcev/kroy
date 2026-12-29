import { Input } from '../ui/NativeControls.jsx';
import { useEffect, useState } from 'react';
import Button from '../ui/Button.jsx';
import Card from '../ui/Card.jsx';
import FormField from '../ui/FormField.jsx';
import OysiteLogo from '../components/OysiteLogo.svg';
import theme from '../styles/AdminTheme.module.css';
import styles from './SignInPage.module.css';
import ValidatedForm from '../ui/ValidatedForm.jsx';
import PasswordRecoveryForm from './PasswordRecoveryForm.jsx';
import SiteInvitationForm from './SiteInvitationForm.jsx';
import { SiteTheme } from '../../site/runtime/SiteRoot.jsx';
import Image from '../../site/components/Image.jsx';

function readCallbackUrl() {
    const value = new URLSearchParams(window.location.search).get('callbackUrl');
    if (!value) return '/admin';

    try {
        const url = new URL(value, window.location.origin);
        if (url.origin !== window.location.origin || url.pathname.startsWith('/auth/')) {
            return '/admin';
        }
        return `${url.pathname}${url.search}${url.hash}`;
    } catch {
        return '/admin';
    }
}

export default function SignInPage() {
    const params = new URLSearchParams(window.location.search);
    const recovery = params.get('recovery');
    const invitation = params.get('invitation');
    const recovering = recovery === 'request' || recovery === 'reset';
    const acceptingInvitation = !recovering && invitation === 'accept';
    const [site, setSite] = useState(null);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);

    useEffect(() => {
        if (acceptingInvitation) return;
        const request = new AbortController();
        fetch('/api/site/auth-appearance', { signal: request.signal })
            .then((response) => response.ok ? response.json() : null)
            .then(setSite)
            .catch(() => {});
        return () => request.abort();
    }, [acceptingInvitation]);

    async function handleSubmit(event) {
        event.preventDefault();
        if (pending) return;

        setPending(true);
        setError('');

        const callbackUrl = readCallbackUrl();

        try {
            const csrfResponse = await fetch('/auth/csrf', { credentials: 'same-origin' });
            if (!csrfResponse.ok) throw new Error('CSRF token request failed');
            const { csrfToken } = await csrfResponse.json();

            const response = await fetch('/auth/callback/credentials', {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'X-Auth-Return-Redirect': '1',
                },
                body: new URLSearchParams({
                    email,
                    password,
                    csrfToken,
                    callbackUrl,
                }),
            });

            const data = await response.json().catch(() => ({}));
            const redirectUrl = data?.url ? new URL(data.url, window.location.origin) : null;
            const authError = redirectUrl?.searchParams.get('error');

            if (response.ok && redirectUrl && !authError) {
                window.location.assign(redirectUrl.href);
                return;
            }

            setError('Неверный email или пароль. Попробуйте ещё раз.');
        } catch {
            setError('Не удалось войти. Попробуйте ещё раз.');
        } finally {
            setPending(false);
        }
    }

    const form = (
        <Card className={styles.window}>
            {site ? (
                <div className={styles.siteBrand}>
                    {site.logo ? <Image src={site.logo} alt={site.name} className={styles.siteLogo} /> : site.name}
                </div>
            ) : (
                <div className={styles.logo} role="img" aria-label="Oysite">
                    <OysiteLogo aria-hidden="true" />
                </div>
            )}
            {recovering ? (
                <PasswordRecoveryForm reset={recovery === 'reset'} />
            ) : acceptingInvitation ? (
                <SiteInvitationForm />
            ) : (
                <>
                    {site
                        ? <h1 className={styles.title}>Вход</h1>
                        : <p className={styles.subtitle}>Авторизуйтесь, чтобы управлять сайтом.</p>}

                    <ValidatedForm className={styles.form} onSubmit={handleSubmit}>
                        <FormField label="Email">
                            <Input
                                type="email"
                                name="email"
                                autoComplete="email"
                                autoFocus
                                value={email}
                                onChange={(event) => setEmail(event.target.value)}
                                required
                            />
                        </FormField>

                        <FormField label="Пароль">
                            <Input
                                type="password"
                                name="password"
                                autoComplete="current-password"
                                value={password}
                                onChange={(event) => setPassword(event.target.value)}
                                required
                            />
                        </FormField>

                        {error && (
                            <p className={styles.error} role="alert">{error}</p>
                        )}

                        <Button className={styles.submit} variant="primary" type="submit" disabled={pending}>
                            {pending ? 'Входим…' : 'Войти'}
                        </Button>
                        <a className={styles.link} href="/auth/signin?recovery=request">Забыли пароль?</a>
                    </ValidatedForm>
                </>
            )}
        </Card>
    );

    return (
        <main className={theme.theme}>
            <SiteTheme
                theme={site?.theme}
                enabled={Boolean(site)}
                className={site ? `${styles.page} ${styles.sitePage}` : styles.page}
            >
                {form}
            </SiteTheme>
        </main>
    );
}
