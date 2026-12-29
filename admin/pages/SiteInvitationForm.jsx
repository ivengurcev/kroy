import { useEffect, useState } from 'react';
import Button from '../ui/Button.jsx';
import FormError from '../ui/FormError.jsx';
import FormField from '../ui/FormField.jsx';
import { Input } from '../ui/NativeControls.jsx';
import ValidatedForm from '../ui/ValidatedForm.jsx';
import { showFieldErrors } from '../ui/formValidation.mjs';
import styles from './SignInPage.module.css';

const linkErrors = {
    invalid_token: 'Ссылка-приглашение недействительна.',
    expired_token: 'Срок действия приглашения истёк. Запросите новое приглашение.',
    consumed_token: 'Приглашение уже использовано. Войдите в свой аккаунт.',
    superseded_token: 'Это приглашение заменено. Откройте ссылку из последнего письма.',
    email_exists: 'Аккаунт с таким email уже существует и не может принять это приглашение.',
};
const requestErrors = {
    rate_limited: 'Слишком много попыток. Попробуйте позже.',
    invalid_password: 'Введите пароль длиной до 1024 символов.',
};

async function requestInvitation(action, body, signal) {
    const response = await fetch(`/api/site-invitations/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
    });
    return response.json();
}

export default function SiteInvitationForm() {
    const [token, setToken] = useState(null);
    const [email, setEmail] = useState('');
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const [done, setDone] = useState(false);

    useEffect(() => {
        const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
        if (!token) {
            setError('invalid_token');
            return;
        }

        const controller = new AbortController();
        setToken(token);
        requestInvitation('lookup', { token }, controller.signal).then((result) => {
            if (controller.signal.aborted) return;
            if (result.email) setEmail(result.email);
            else setError(result.error || 'failed');
        }).catch(() => {
            if (!controller.signal.aborted) setError('failed');
        });
        return () => controller.abort();
    }, []);

    async function submit(event) {
        event.preventDefault();
        if (pending) return;
        const form = event.currentTarget;
        const values = new FormData(form);
        const password = values.get('password');
        if (password !== values.get('confirmPassword')) {
            showFieldErrors(form, { confirmPassword: 'Пароли не совпадают.' });
            return;
        }

        setPending(true);
        setError('');
        try {
            const result = await requestInvitation('accept', { token, password });
            if (!result.ok) {
                setError(result.error || 'failed');
                return;
            }
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
            setToken(null);
            setDone(true);
        } catch {
            setError('failed');
        } finally {
            setPending(false);
        }
    }

    return (
        <>
            <h1 className={styles.title}>Приглашение администратора</h1>
            {done ? (
                <p className={styles.subtitle} role="status">Приглашение принято. Теперь можно войти.</p>
            ) : linkErrors[error] || (!email && error) ? (
                <p className={styles.error} role="alert">
                    {linkErrors[error] ?? requestErrors[error] ?? 'Не удалось проверить приглашение. Обновите страницу.'}
                </p>
            ) : !email ? (
                <p className={styles.subtitle} role="status">Проверяем приглашение…</p>
            ) : (
                <ValidatedForm className={styles.form} method="post" onSubmit={submit}>
                    <FormField label="Email">
                        <Input type="email" name="email" autoComplete="username" value={email} readOnly />
                    </FormField>
                    <FormField label="Пароль">
                        <Input type="password" name="password" autoComplete="new-password" maxLength={1024} required />
                    </FormField>
                    <FormField label="Повторите пароль">
                        <Input type="password" name="confirmPassword" autoComplete="new-password" maxLength={1024} required />
                    </FormField>
                    {error && <FormError>{requestErrors[error] ?? 'Не удалось принять приглашение. Попробуйте ещё раз.'}</FormError>}
                    <Button className={styles.submit} variant="primary" type="submit" disabled={pending}>
                        {pending ? 'Принимаем приглашение…' : 'Принять приглашение'}
                    </Button>
                </ValidatedForm>
            )}
            <div className={styles.form}>
                <a className={styles.link} href="/auth/signin">Вернуться ко входу</a>
            </div>
        </>
    );
}
