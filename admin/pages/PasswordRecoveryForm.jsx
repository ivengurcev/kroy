import { useState } from 'react';
import Button from '../ui/Button.jsx';
import FormField from '../ui/FormField.jsx';
import { Input } from '../ui/NativeControls.jsx';
import ValidatedForm from '../ui/ValidatedForm.jsx';
import styles from './SignInPage.module.css';

const invalidLink = 'Ссылка недействительна или срок её действия истёк.';
const errors = {
    invalid_email: 'Введите корректный email.',
    invalid_password: 'Введите новый пароль длиной до 1024 символов.',
    invalid_token: invalidLink,
    rate_limited: 'Слишком много попыток. Попробуйте позже.',
};

export default function PasswordRecoveryForm({ reset }) {
    const [token] = useState(() => reset ? new URLSearchParams(window.location.hash.slice(1)).get('token') : null);
    const [pending, setPending] = useState(false);
    const [done, setDone] = useState(false);
    const [error, setError] = useState('');
    const unusableLink = reset && (!token || error === 'invalid_token');

    async function submit(event) {
        event.preventDefault();
        if (pending) return;
        const values = new FormData(event.currentTarget);
        const password = values.get('password');
        if (reset && password !== values.get('confirmPassword')) {
            setError('mismatch');
            return;
        }

        setError('');
        setPending(true);
        try {
            const response = await fetch(reset ? '/api/password-reset' : '/api/password-reset/request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(reset ? { token, password } : { email: values.get('email') }),
            });
            if (!response.ok) {
                setError((await response.json()).error || 'failed');
                return;
            }
            if (reset) window.history.replaceState(null, '', window.location.pathname + window.location.search);
            setDone(true);
        } catch {
            setError('failed');
        } finally {
            setPending(false);
        }
    }

    return (
        <>
            <h1 className={styles.title}>{reset ? 'Новый пароль' : 'Восстановление пароля'}</h1>
            {done ? (
                <p className={styles.subtitle} role="status">
                    {reset ? 'Пароль изменён. Теперь можно войти с новым паролем.'
                        : 'Если этот email связан с активной учётной записью, мы отправим ссылку для сброса пароля.'}
                </p>
            ) : unusableLink ? (
                <p className={styles.subtitle} role="alert">{invalidLink}</p>
            ) : (
                <ValidatedForm className={styles.form} method="post" onSubmit={submit}>
                    {reset ? (
                        <>
                            <FormField label="Новый пароль">
                                <Input type="password" name="password" autoComplete="new-password" maxLength={1024} required />
                            </FormField>
                            <FormField label="Повторите новый пароль">
                                <Input type="password" name="confirmPassword" autoComplete="new-password" maxLength={1024} required />
                            </FormField>
                        </>
                    ) : (
                        <FormField label="Email">
                            <Input type="email" name="email" autoComplete="email" maxLength={254} required />
                        </FormField>
                    )}
                    {error && (
                        <p className={styles.error} role="alert">
                            {error === 'mismatch' ? 'Пароли не совпадают.'
                                : errors[error] ?? 'Не удалось выполнить запрос. Попробуйте ещё раз.'}
                        </p>
                    )}
                    <Button className={styles.submit} variant="primary" type="submit" disabled={pending}>
                        {pending ? 'Отправляем…' : reset ? 'Сохранить пароль' : 'Отправить ссылку'}
                    </Button>
                </ValidatedForm>
            )}
            <div className={styles.form}>
                {unusableLink && <a className={styles.link} href="/auth/signin?recovery=request">Запросить новую ссылку</a>}
                <a className={styles.link} href="/auth/signin">Вернуться ко входу</a>
            </div>
        </>
    );
}
