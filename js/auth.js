/* SDPI - autenticação Supabase */
const $ = id => document.getElementById(id);

// Traduz os erros mais comuns do Supabase Auth para mensagens claras.
function authMessage(error) {
    const msg = String(error?.message || '').toLowerCase();
    if (msg.includes('email not confirmed')) return 'Seu e-mail ainda não foi confirmado. Insira o código enviado para a sua caixa de entrada.';
    if (msg.includes('invalid login credentials')) return 'E-mail ou senha incorretos.';
    if (msg.includes('user already registered')) return 'Já existe uma conta com este e-mail. Use a aba Entrar.';
    if (msg.includes('token has expired') || msg.includes('otp_expired') || msg.includes('invalid token')) return 'Código ou link inválido/expirado. Solicite um novo.';
    if (msg.includes('rate limit') || msg.includes('too many')) return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.';
    if (msg.includes('failed to fetch') || msg.includes('network')) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
    if (msg.includes('new password should be different')) return 'A nova senha precisa ser diferente da senha anterior.';
    return error?.message || 'Erro desconhecido.';
}

const ALLOWED_EMAIL_DOMAIN = 'ifpa.edu.br';
const ALLOWED_EXCEPTION_EMAILS = ['reanmarcio53@gmail.com'];

let pendingEmail = '';
let pendingName = '';
let isPasswordRecovery = false;   // true quando a pessoa chegou pelo link do e-mail
let resetEmail = '';              // e-mail que recebeu o código de redefinição

function isAllowedInstitutionalEmail(email) {
    const value = String(email || '').trim().toLowerCase();
    if (ALLOWED_EXCEPTION_EMAILS.includes(value)) return true;
    const parts = value.split('@');
    return parts.length === 2 && parts[1] === ALLOWED_EMAIL_DOMAIN && parts[0].length > 0;
}

function setupResetScreen() {
    const byLink = isPasswordRecovery;
    $('resetCodeGroup').classList.toggle('hidden', byLink);
    $('resetCode').required = !byLink;
    $('resetActions').classList.toggle('hidden', byLink);
    $('resetEmailDisplay').textContent = resetEmail;
    $('resetIntro').textContent = byLink
        ? 'Escolha uma nova senha com pelo menos 6 caracteres para acessar sua conta no SDPI.'
        : 'Enviamos um e-mail para você. Se ele trouxer um link, basta clicar nele e escolher a nova senha. Se trouxer um código, digite-o abaixo junto com a nova senha.';
    $('resetCode').value = '';
    $('newPassword').value = '';
    $('confirmNewPassword').value = '';
}

function showScreen(screen) {
    $('loginScreen').classList.toggle('hidden', screen !== 'login');
    $('registerScreen').classList.toggle('hidden', screen !== 'register');
    $('verifyScreen').classList.toggle('hidden', screen !== 'verify');
    $('forgotScreen').classList.toggle('hidden', screen !== 'forgot');
    $('resetPasswordScreen').classList.toggle('hidden', screen !== 'reset');
}

async function register(e) {
    e.preventDefault();
    const button = e.submitter || $('registerForm').querySelector('[type="submit"]');
    const name = $('regName').value.trim();
    const email = $('regEmail').value.trim().toLowerCase();
    const password = $('regPassword').value;
    if (!isAllowedInstitutionalEmail(email)) return alert('Use seu e-mail institucional com domínio @ifpa.edu.br para criar uma conta.');
    if (password.length < 6) return alert('A senha precisa ter pelo menos 6 caracteres.');
    if (!name) return alert('Informe seu nome completo.');

    button.disabled = true;
    button.textContent = 'Enviando código...';
    try {
        const { data, error } = await supabaseClient.auth.signUp({
            email, password, options: { data: { name } }
        });
        if (error) throw error;

        if (data.session) {
            alert('Cadastro realizado! Sua conta já está conectada.');
            location.replace('index.html');
            return;
        }

        pendingEmail = email;
        pendingName = name;
        $('verifyEmailDisplay').textContent = email;
        $('verifyCode').value = '';
        showScreen('verify');
        $('verifyCode').focus();
    } catch (error) {
        alert('Não foi possível criar a conta: ' + authMessage(error));
    } finally {
        button.disabled = false;
        button.textContent = 'Enviar código de confirmação';
    }
}

async function verifyRegistrationCode(e) {
    e.preventDefault();
    const button = e.submitter || $('verifyForm').querySelector('[type="submit"]');
    const token = $('verifyCode').value.trim();
    if (!pendingEmail) {
        showScreen('register');
        return;
    }
    if (token.length < 6) {
        return alert('Digite o código de confirmação enviado para o seu e-mail.');
    }

    button.disabled = true;
    button.textContent = 'Verificando código...';
    try {
        const { data, error } = await supabaseClient.auth.verifyOtp({
            email: pendingEmail,
            token,
            type: 'signup'
        });
        if (error) throw error;

        alert('E-mail confirmado com sucesso! Bem-vindo(a) ao SDPI.');
        location.replace('index.html');
    } catch (error) {
        alert('Falha na verificação: ' + authMessage(error));
    } finally {
        button.disabled = false;
        button.textContent = 'Verificar e concluir cadastro';
    }
}

async function resendVerificationCode() {
    if (!pendingEmail) return;
    const btn = $('resendCodeBtn');
    btn.disabled = true;
    btn.textContent = 'Reenviando...';
    try {
        const { error } = await supabaseClient.auth.resend({
            type: 'signup',
            email: pendingEmail
        });
        if (error) throw error;
        alert('Um novo código foi enviado para ' + pendingEmail + '. Verifique sua caixa de entrada e spam.');
    } catch (error) {
        alert('Não foi possível reenviar o código: ' + authMessage(error));
    } finally {
        btn.disabled = false;
        btn.textContent = 'Reenviar código';
    }
}

async function login(e) {
    e.preventDefault();
    const button = e.submitter || $('loginForm').querySelector('[type="submit"]');
    const email = $('loginEmail').value.trim().toLowerCase();
    const password = $('loginPassword').value;
    if (!isAllowedInstitutionalEmail(email)) return alert('O acesso é permitido somente com e-mail institucional @ifpa.edu.br.');
    button.disabled = true;
    button.textContent = 'Entrando...';
    try {
        const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) throw error;
        location.replace('index.html');
    } catch (error) {
        alert('Não foi possível entrar: ' + authMessage(error));
        button.disabled = false;
        button.textContent = 'Entrar';
    }
}

async function sendResetEmail(email) {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + window.location.pathname
    });
    if (error) throw error;
}

async function requestPasswordReset(e) {
    e.preventDefault();
    const button = e.submitter || $('forgotForm').querySelector('[type="submit"]');
    const email = $('forgotEmail').value.trim().toLowerCase();
    if (!isAllowedInstitutionalEmail(email)) {
        return alert('A redefinição de senha é permitida somente para e-mails @ifpa.edu.br.');
    }

    button.disabled = true;
    button.textContent = 'Enviando e-mail...';
    try {
        await sendResetEmail(email);
        resetEmail = email;
        isPasswordRecovery = false;
        setupResetScreen();
        showScreen('reset');
        $('resetCode').focus();
    } catch (error) {
        alert('Não foi possível enviar o e-mail de redefinição: ' + authMessage(error));
    } finally {
        button.disabled = false;
        button.textContent = 'Enviar e-mail de redefinição';
    }
}

async function resendResetCode() {
    if (!resetEmail) return showScreen('forgot');
    const btn = $('resendResetBtn');
    btn.disabled = true;
    btn.textContent = 'Reenviando...';
    try {
        await sendResetEmail(resetEmail);
        alert('Enviamos um novo código para ' + resetEmail + '. Confira também a pasta de spam.');
    } catch (error) {
        alert('Não foi possível reenviar o código: ' + authMessage(error));
    } finally {
        btn.disabled = false;
        btn.textContent = 'Reenviar código';
    }
}

async function updateNewPassword(e) {
    e.preventDefault();
    const button = e.submitter || $('resetPasswordForm').querySelector('[type="submit"]');
    const password = $('newPassword').value;
    const confirmPassword = $('confirmNewPassword').value;
    const code = $('resetCode').value.trim();

    if (!isPasswordRecovery && code.length < 6) return alert('Digite o código de redefinição enviado para o seu e-mail.');
    if (password.length < 6) return alert('A nova senha deve ter pelo menos 6 caracteres.');
    if (password !== confirmPassword) return alert('As senhas digitadas não coincidem.');

    button.disabled = true;
    button.textContent = 'Salvando nova senha...';
    try {
        if (!isPasswordRecovery) {
            const { error: otpError } = await supabaseClient.auth.verifyOtp({ email: resetEmail, token: code, type: 'recovery' });
            if (otpError) throw otpError;
        }
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) throw error;

        isPasswordRecovery = false;
        alert('Senha redefinida com sucesso! Você já está conectado(a).');
        location.replace('index.html');
    } catch (error) {
        alert('Não foi possível atualizar a senha: ' + authMessage(error));
    } finally {
        button.disabled = false;
        button.textContent = 'Salvar nova senha';
    }
}

document.addEventListener('DOMContentLoaded', () => {
    if (new URLSearchParams(location.search).get('motivo') === 'enviar') {
        $('loginHint').textContent = 'Entre ou crie uma conta para enviar o seu projeto à vitrine.';
    }
    $('loginForm').addEventListener('submit', login);
    $('registerForm').addEventListener('submit', register);
    $('verifyForm').addEventListener('submit', verifyRegistrationCode);
    $('forgotForm').addEventListener('submit', requestPasswordReset);
    $('resetPasswordForm').addEventListener('submit', updateNewPassword);

    $('resendCodeBtn').addEventListener('click', resendVerificationCode);
    $('backToRegisterBtn').addEventListener('click', () => showScreen('register'));

    $('forgotPasswordBtn').addEventListener('click', () => {
        const currentLoginEmail = $('loginEmail').value.trim();
        if (currentLoginEmail) $('forgotEmail').value = currentLoginEmail;
        showScreen('forgot');
        $('forgotEmail').focus();
    });
    $('backToLoginFromForgotBtn').addEventListener('click', () => showScreen('login'));
    $('resendResetBtn').addEventListener('click', resendResetCode);
    $('backToLoginFromResetBtn').addEventListener('click', () => showScreen('login'));

    document.addEventListener('click', e => {
        const link = e.target.closest('[data-screen]');
        if (link) {
            e.preventDefault();
            showScreen(link.dataset.screen);
        }
    });
    document.addEventListener('error', e => {
        const img = e.target;
        if (img.tagName === 'IMG' && img.dataset.fallback && !img.src.endsWith(img.dataset.fallback)) {
            img.src = img.dataset.fallback;
        }
    }, true);

    supabaseClient.auth.onAuthStateChange((event) => {
        if (event === 'PASSWORD_RECOVERY') {
            isPasswordRecovery = true;
            setupResetScreen();
            showScreen('reset');
            $('newPassword')?.focus();
        }
    });

    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(location.search);
    if (hashParams.get('error_description')) {
        alert('O link de redefinição é inválido ou expirou. Solicite um novo código.');
        history.replaceState(null, '', location.pathname);
        showScreen('forgot');
    } else if (hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery') {
        isPasswordRecovery = true;
        setupResetScreen();
        showScreen('reset');
    } else {
        supabaseClient.auth.getSession().then(({ data: { session }, error }) => {
            if (error) console.warn('Não foi possível verificar a sessão:', error.message);
            if (session && !isPasswordRecovery) location.replace('index.html');
        }).catch(error => {
            console.error('Falha ao consultar sessão:', error);
        });
    }
});
