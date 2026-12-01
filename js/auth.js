/* SDPI - autenticação Supabase */
const $ = id => document.getElementById(id);

// Traduz os erros mais comuns do Supabase Auth para mensagens claras.
function authMessage(error) {
    const msg = String(error?.message || '').toLowerCase();
    if (msg.includes('email not confirmed')) return 'Seu e-mail ainda não foi confirmado. Abra a mensagem de confirmação enviada para a sua caixa de entrada (veja também o spam) e clique no link antes de entrar.';
    if (msg.includes('invalid login credentials')) return 'E-mail ou senha incorretos.';
    if (msg.includes('user already registered')) return 'Já existe uma conta com este e-mail. Use a aba Entrar.';
    if (msg.includes('rate limit') || msg.includes('too many')) return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.';
    if (msg.includes('failed to fetch') || msg.includes('network')) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
    return error?.message || 'Erro desconhecido.';
}

function showScreen(screen) {
    $('loginScreen').classList.toggle('hidden', screen !== 'login');
    $('registerScreen').classList.toggle('hidden', screen !== 'register');
}

async function register(e) {
    e.preventDefault();
    const button = e.submitter || $('registerForm').querySelector('[type="submit"]');
    const name = $('regName').value.trim();
    const email = $('regEmail').value.trim().toLowerCase();
    const password = $('regPassword').value;
    if (password.length < 6) return alert('A senha precisa ter pelo menos 6 caracteres.');
    if (!name) return alert('Informe seu nome completo.');

    button.disabled = true;
    button.textContent = 'Criando conta...';
    try {
        const { data, error } = await supabaseClient.auth.signUp({
            email, password, options: { data: { name } }
        });
        if (error) throw error;
        e.target.reset();
        if (data.session) {
            alert('Cadastro realizado! Sua conta já está conectada.');
            location.replace('index.html');
        } else {
            alert('Cadastro iniciado! Se a confirmação por e-mail estiver ativada, confira sua caixa de entrada antes de entrar.');
            showScreen('login');
        }
    } catch (error) {
        alert('Não foi possível criar a conta: ' + authMessage(error));
    } finally {
        button.disabled = false;
        button.textContent = 'Criar conta';
    }
}

async function login(e) {
    e.preventDefault();
    const button = e.submitter || $('loginForm').querySelector('[type="submit"]');
    const email = $('loginEmail').value.trim().toLowerCase();
    const password = $('loginPassword').value;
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

document.addEventListener('DOMContentLoaded', () => {
    if (new URLSearchParams(location.search).get('motivo') === 'enviar') {
        $('loginHint').textContent = 'Entre ou crie uma conta para enviar o seu projeto à vitrine.';
    }
    // Os eventos são registrados antes de consultar a sessão: a tela continua utilizável
    // mesmo quando o Supabase demora ou está temporariamente indisponível.
    $('registerForm').addEventListener('submit', register);
    $('loginForm').addEventListener('submit', login);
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

    supabaseClient.auth.getSession().then(({ data: { session }, error }) => {
        if (error) console.warn('Não foi possível verificar a sessão:', error.message);
        if (session) location.replace('index.html');
    }).catch(error => {
        console.error('Falha ao consultar sessão:', error);
    });
});
