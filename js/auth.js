/* SDPI - autenticação Supabase */
const $ = id => document.getElementById(id);
const CODE_LENGTH = 8;   // tamanho do código enviado por e-mail (Supabase: Email OTP length)
const isValidCode = code => new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code);

// Traduz os erros mais comuns do Supabase Auth para mensagens claras.
function authMessage(error) {
    const msg = String(error?.message || '').toLowerCase();
    if (msg.includes('email not confirmed')) return 'Seu e-mail ainda não foi confirmado. Insira o código enviado para a sua caixa de entrada.';
    if (msg.includes('invalid login credentials')) return 'E-mail ou senha incorretos.';
    if (msg.includes('user already registered')) return 'Já existe uma conta com este e-mail. Use a aba Entrar.';
    if (msg.includes('token has expired') || msg.includes('otp_expired') || msg.includes('invalid token')) return 'Código inválido ou expirado. Confira os dígitos ou solicite um novo código.';
    if (msg.includes('rate limit') || msg.includes('too many')) return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.';
    if (msg.includes('failed to fetch') || msg.includes('network')) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
    if (msg.includes('new password should be different')) return 'A nova senha precisa ser diferente da senha anterior.';
    return error?.message || 'Erro desconhecido.';
}

const ALLOWED_EMAIL_DOMAIN = 'ifpa.edu.br';
const ALLOWED_EXCEPTION_EMAILS = ['reanmarcio53@gmail.com'];

let pendingEmail = '';
let pendingName = '';
let resetEmail = '';              // e-mail que recebeu o código de redefinição

function isAllowedInstitutionalEmail(email) {
    const value = String(email || '').trim().toLowerCase();
    if (ALLOWED_EXCEPTION_EMAILS.includes(value)) return true;
    const parts = value.split('@');
    return parts.length === 2 && parts[1] === ALLOWED_EMAIL_DOMAIN && parts[0].length > 0;
}

function setupResetScreen() {
    $('resetEmailDisplay').textContent = resetEmail;
    $('resetIntro').textContent = 'Enviamos um código de verificação para o seu e-mail. Digite o código abaixo e escolha a nova senha.';
    $('resetCode').value = '';
    $('newPassword').value = '';
    $('confirmNewPassword').value = '';
}

/* Espera antes de permitir novo pedido (evita pedidos repetidos e o limite de e-mails por hora) */
function startCooldown(button, label, seconds = 60) {
    let left = seconds;
    button.disabled = true;
    const tick = () => {
        if (left <= 0) { button.disabled = false; button.textContent = label; return; }
        button.textContent = `${label} (${left}s)`;
        left -= 1;
        setTimeout(tick, 1000);
    };
    tick();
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
    const token = $('verifyCode').value.replace(/\s+/g, '');
    if (!pendingEmail) {
        showScreen('register');
        return;
    }
    if (!isValidCode(token)) {
        return alert(`Digite o código de ${CODE_LENGTH} dígitos (apenas números) enviado para o seu e-mail.`);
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
        startCooldown(btn, 'Reenviar código');
    } catch (error) {
        alert('Não foi possível reenviar o código: ' + authMessage(error));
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
    // O e-mail traz somente o código (sem link); por isso não há redirectTo.
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email);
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
    button.textContent = 'Enviando código...';
    try {
        await sendResetEmail(email);
        resetEmail = email;
        setupResetScreen();
        showScreen('reset');
        startCooldown($('resendResetBtn'), 'Reenviar código');
        $('resetCode').focus();
        button.disabled = false;
        button.textContent = 'Enviar código por e-mail';
    } catch (error) {
        alert('Não foi possível enviar o código: ' + authMessage(error));
        button.disabled = false;
        button.textContent = 'Enviar código por e-mail';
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
        startCooldown(btn, 'Reenviar código');
    } catch (error) {
        alert('Não foi possível reenviar o código: ' + authMessage(error));
        btn.disabled = false;
        btn.textContent = 'Reenviar código';
    }
}

async function updateNewPassword(e) {
    e.preventDefault();
    const button = e.submitter || $('resetPasswordForm').querySelector('[type="submit"]');
    const password = $('newPassword').value;
    const confirmPassword = $('confirmNewPassword').value;
    const code = $('resetCode').value.replace(/\s+/g, '');

    if (!resetEmail) { showScreen('forgot'); return alert('Informe o seu e-mail para receber o código.'); }
    if (!isValidCode(code)) return alert(`Digite o código de ${CODE_LENGTH} dígitos (apenas números) enviado para o seu e-mail.`);
    if (password.length < 6) return alert('A nova senha deve ter pelo menos 6 caracteres.');
    if (password !== confirmPassword) return alert('As senhas digitadas não coincidem.');

    button.disabled = true;
    button.textContent = 'Salvando nova senha...';
    try {
        const { error: otpError } = await supabaseClient.auth.verifyOtp({ email: resetEmail, token: code, type: 'recovery' });
        if (otpError) throw otpError;
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) throw error;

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

    // Link antigo de redefinição (de e-mails enviados antes): não usamos mais link, só código.
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(location.search);
    const linkAntigo = hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery' || hashParams.get('error_description');
    if (linkAntigo) {
        history.replaceState(null, '', location.pathname);
        // espera o Supabase terminar de ler o link e só então encerra a sessão criada por ele
        supabaseClient.auth.getSession().then(() => supabaseClient.auth.signOut()).catch(() => {});
        alert('A redefinição de senha agora é feita somente por código. Informe o seu e-mail para receber um novo código.');
        showScreen('forgot');
    } else {
        supabaseClient.auth.getSession().then(({ data: { session }, error }) => {
            if (error) console.warn('Não foi possível verificar a sessão:', error.message);
            if (session) location.replace('index.html');
        }).catch(error => {
            console.error('Falha ao consultar sessão:', error);
        });
    }
});
