/* SDPI - tela de acesso: entrar, criar conta, confirmar e-mail e trocar a senha.
   Tudo passa pelo Supabase Auth. Os e-mails trazem um código numérico (sem link). */
const $ = id => document.getElementById(id);
const CODE_LENGTH = 8;   // precisa ser igual a "Email OTP Length" no painel do Supabase
const MIN_PASSWORD = 8;   // igual a "Minimum password length" no painel do Supabase
const CODE_MSG = `Digite o código de ${CODE_LENGTH} dígitos (apenas números) enviado para o seu e-mail.`;
const isValidCode = code => new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code);

/* Mesma regra do banco (gatilho enforce_ifpa_email_domain e função is_allowed_email).
   Aqui ela só serve para avisar antes; quem bloqueia de verdade é o banco. */
const ALLOWED_EMAIL_DOMAIN = 'ifpa.edu.br';
const ALLOWED_EXCEPTION_EMAILS = ['reanmarcio53@gmail.com'];
const isAllowedEmail = email =>
    ALLOWED_EXCEPTION_EMAILS.includes(email) || /^[^@\s]+@ifpa\.edu\.br$/.test(email);

let pendingEmail = '';   // e-mail esperando o código de cadastro
let resetEmail = '';     // e-mail esperando o código de nova senha

const SCREENS = { login: 'loginScreen', register: 'registerScreen', verify: 'verifyScreen', forgot: 'forgotScreen', reset: 'resetPasswordScreen' };
function showScreen(name) {
    document.querySelectorAll('.auth-card').forEach(card => card.classList.toggle('hidden', card.id !== SCREENS[name]));
}

/* Erro de validação: mostrado como está, sem o prefixo "Não foi possível..." */
const fail = message => { throw Object.assign(new Error(message), { plain: true }); };
const readEmail = id => $(id).value.trim().toLowerCase();
const readCode = id => $(id).value.replace(/\s+/g, '');

/* Traduz os erros mais comuns do Supabase Auth (que vêm em inglês) */
function authMessage(error) {
    const msg = String(error?.message || '').toLowerCase();
    if (msg.includes('email not confirmed')) return 'Seu e-mail ainda não foi confirmado. Insira o código enviado para a sua caixa de entrada.';
    if (msg.includes('invalid login credentials')) return 'E-mail ou senha incorretos.';
    if (msg.includes('user already registered')) return 'Já existe uma conta com este e-mail. Use a aba Entrar.';
    if (msg.includes('token has expired') || msg.includes('otp_expired') || msg.includes('invalid token')) return 'Código inválido ou expirado. Confira os dígitos ou solicite um novo código.';
    if (msg.includes('rate limit') || msg.includes('too many')) return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.';
    if (msg.includes('failed to fetch') || msg.includes('network')) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
    if (msg.includes('new password should be different')) return 'A nova senha precisa ser diferente da senha anterior.';
    if (msg.includes('password should be at least')) return `A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`;
    if (msg.includes('database error saving new user')) return 'Use seu e-mail institucional com domínio @ifpa.edu.br.';
    return error?.message || 'Erro desconhecido.';
}

/* Trava o botão e troca o texto enquanto a tarefa roda */
async function busy(button, text, task) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = text;
    try { return await task(); }
    finally { button.disabled = false; button.textContent = label; }
}

/* Espera antes de permitir novo envio (o Supabase limita os e-mails por hora) */
function startCooldown(button, seconds = 60) {
    const label = button.textContent;
    button.disabled = true;
    const tick = () => {
        if (seconds <= 0) { button.disabled = false; button.textContent = label; return; }
        button.textContent = `${label} (${seconds--}s)`;
        setTimeout(tick, 1000);
    };
    tick();
}

/* Liga um formulário à sua tarefa, com botão ocupado e mensagem de erro */
function onSubmit(formId, busyText, errorPrefix, task) {
    $(formId).addEventListener('submit', async e => {
        e.preventDefault();
        try { await busy(e.submitter || e.target.querySelector('[type="submit"]'), busyText, task); }
        catch (error) { alert(error.plain ? error.message : errorPrefix + authMessage(error)); }
    });
}

/* Botões "Reenviar código" */
function onResend(buttonId, getEmail, send) {
    $(buttonId).addEventListener('click', async e => {
        const email = getEmail();
        if (!email) return;
        const button = e.currentTarget;
        try {
            await busy(button, 'Reenviando...', () => send(email));
            alert(`Enviamos um novo código para ${email}. Confira também a pasta de spam.`);
            startCooldown(button);
        } catch (error) {
            alert('Não foi possível reenviar o código: ' + authMessage(error));
        }
    });
}

const sendSignupCode = email => supabaseClient.auth.resend({ type: 'signup', email }).then(r => { if (r.error) throw r.error; });
const sendResetCode = email => supabaseClient.auth.resetPasswordForEmail(email).then(r => { if (r.error) throw r.error; });

document.addEventListener('DOMContentLoaded', () => {
    /* Entrar */
    onSubmit('loginForm', 'Entrando...', 'Não foi possível entrar: ', async () => {
        const email = readEmail('loginEmail');
        if (!isAllowedEmail(email)) fail('O acesso é permitido somente com e-mail institucional @ifpa.edu.br.');
        const { error } = await supabaseClient.auth.signInWithPassword({ email, password: $('loginPassword').value });
        if (error) throw error;
        location.replace('index.html');
    });

    /* Criar conta: o Supabase envia o código de confirmação por e-mail */
    onSubmit('registerForm', 'Enviando código...', 'Não foi possível criar a conta: ', async () => {
        const name = $('regName').value.trim();
        const email = readEmail('regEmail');
        const password = $('regPassword').value;
        if (!name) fail('Informe seu nome completo.');
        if (!isAllowedEmail(email)) fail('Use seu e-mail institucional com domínio @ifpa.edu.br para criar uma conta.');
        if (password.length < MIN_PASSWORD) fail(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`);
        const { data, error } = await supabaseClient.auth.signUp({ email, password, options: { data: { name } } });
        if (error) throw error;
        if (data.session) return location.replace('index.html');   // confirmação por e-mail desligada no painel
        pendingEmail = email;
        $('verifyEmailDisplay').textContent = email;
        $('verifyCode').value = '';
        showScreen('verify');
        $('verifyCode').focus();
    });

    /* Confirmar o cadastro com o código */
    onSubmit('verifyForm', 'Verificando código...', 'Falha na verificação: ', async () => {
        if (!pendingEmail) return showScreen('register');
        const token = readCode('verifyCode');
        if (!isValidCode(token)) fail(CODE_MSG);
        const { error } = await supabaseClient.auth.verifyOtp({ email: pendingEmail, token, type: 'signup' });
        if (error) throw error;
        alert('E-mail confirmado com sucesso! Bem-vindo(a) ao SDPI.');
        location.replace('index.html');
    });

    /* Esqueci a senha: pede o código */
    onSubmit('forgotForm', 'Enviando código...', 'Não foi possível enviar o código: ', async () => {
        const email = readEmail('forgotEmail');
        if (!isAllowedEmail(email)) fail('A redefinição de senha é permitida somente para e-mails @ifpa.edu.br.');
        await sendResetCode(email);
        resetEmail = email;
        $('resetEmailDisplay').textContent = email;
        ['resetCode', 'newPassword', 'confirmNewPassword'].forEach(id => { $(id).value = ''; });
        showScreen('reset');
        startCooldown($('resendResetBtn'));
        $('resetCode').focus();
    });

    /* Nova senha: confere o código e grava a senha */
    onSubmit('resetPasswordForm', 'Salvando nova senha...', 'Não foi possível atualizar a senha: ', async () => {
        if (!resetEmail) { showScreen('forgot'); fail('Informe o seu e-mail para receber o código.'); }
        const token = readCode('resetCode');
        const password = $('newPassword').value;
        if (!isValidCode(token)) fail(CODE_MSG);
        if (password.length < MIN_PASSWORD) fail(`A nova senha deve ter pelo menos ${MIN_PASSWORD} caracteres.`);
        if (password !== $('confirmNewPassword').value) fail('As senhas digitadas não coincidem.');
        const { error: otpError } = await supabaseClient.auth.verifyOtp({ email: resetEmail, token, type: 'recovery' });
        if (otpError) throw otpError;
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) throw error;
        alert('Senha redefinida com sucesso! Você já está conectado(a).');
        location.replace('index.html');
    });

    onResend('resendCodeBtn', () => pendingEmail, sendSignupCode);
    onResend('resendResetBtn', () => resetEmail, sendResetCode);

    $('forgotPasswordBtn').addEventListener('click', () => {
        $('forgotEmail').value = $('loginEmail').value.trim();
        showScreen('forgot');
        $('forgotEmail').focus();
    });

    /* Links e botões com data-screen trocam de tela (abas, "Voltar para o login", "Alterar e-mail") */
    document.addEventListener('click', e => {
        const link = e.target.closest('[data-screen]');
        if (!link) return;
        e.preventDefault();
        showScreen(link.dataset.screen);
    });

    if (new URLSearchParams(location.search).get('motivo') === 'enviar') {
        $('loginHint').textContent = 'Entre ou crie uma conta para enviar o seu projeto à vitrine.';
    }

    /* Quem já está conectado vai direto para a vitrine */
    supabaseClient.auth.getSession()
        .then(({ data: { session } }) => { if (session) location.replace('index.html'); })
        .catch(error => console.warn('Não foi possível verificar a sessão:', error));
});
