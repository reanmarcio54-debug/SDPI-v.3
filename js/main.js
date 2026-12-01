/* SDPI - IFPA Campus Óbidos | dados compartilhados via Supabase */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const size = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fmtDate = iso => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '');
const ico = id => `<svg class="ico" aria-hidden="true"><use href="#i-${id}"/></svg>`;

const BUCKET = 'sdpi-documents', IMG_BUCKET = 'sdpi-images';
const MAX_SIZE = 10 * 1024 * 1024, MAX_FILES = 5, MAX_IMG = 5 * 1024 * 1024;
const IMG_EXTS = ['jpg', 'jpeg', 'png'];
const NO_IMG = 'img/sem-imagem.svg';
const CATEGORIES = ['Informática', 'TADS', 'Meio Ambiente', 'Agropecuária', 'Floresta', 'LEDOC', 'Outro'];
const FEATURED = 6, PAGE = 9;
const IMG_MSG = 'A imagem precisa ser JPG ou PNG de até 5 MB.';

const extOf = name => String(name).split('.').pop().toLowerCase();
const imgMime = name => (extOf(name) === 'png' ? 'image/png' : 'image/jpeg');
const imgInvalid = f => !IMG_EXTS.includes(extOf(f.name)) || f.size > MAX_IMG;
const imagePathFromUrl = url => {
    const m = String(url || '').match(/\/storage\/v1\/object\/public\/sdpi-images\/(.+)$/);
    return m ? decodeURIComponent(m[1]) : null;
};

/* Aceita links com ou sem https://, só http/https, e devolve o endereço normalizado. */
function normalizeUrl(raw) {
    let u = String(raw || '').trim();
    if (!u) return { url: null };
    if (/\s/.test(u) || /^(javascript|data|vbscript|file|ftp|mailto|tel|blob):/i.test(u)) return { error: true };
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u.replace(/^\/\//, '');
    try {
        const x = new URL(u);
        if (!/^https?:$/.test(x.protocol)) return { error: true };
        if (!x.hostname.includes('.') && x.hostname !== 'localhost') return { error: true };
        return { url: x.href };
    } catch { return { error: true }; }
}

/* ---------- Estado ---------- */
let user = null, isAdmin = false, slide = 0, projects = [];
let filter = 'Todos', query = '', shown = PAGE;
let pickedImage = null, pickedPdfs = [];

const featured = () => projects.slice(0, FEATURED);
const canDelete = p => !!user && (p.userId === user.id || isAdmin);

function toast(msg, type = 'info') {
    const box = $('toasts');
    if (!box) return window.alert(msg);
    const t = document.createElement('div');
    t.className = 'toast toast-' + type;
    t.setAttribute('role', type === 'error' ? 'alert' : 'status');
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.classList.add('out'), 4500);
    setTimeout(() => t.remove(), 5000);
}

function mapProject(row) {
    return {
        id: row.id, title: row.title, category: row.category, type: row.project_type || 'Projeto',
        url: row.project_url || '', img: row.image_url || NO_IMG, summary: row.summary || '',
        author: row.profiles?.name || 'Autor não identificado', userId: row.user_id, created: row.created_at,
        articles: (row.project_documents || []).map(d => ({
            id: d.id, name: d.file_name, size: Number(d.file_size || 0), path: d.file_path
        }))
    };
}

/* ---------- Janelas ---------- */
function openModal(id) {
    const el = $(id);
    el.classList.remove('hidden');
    document.body.classList.add('modal-open');
    (el.querySelector('#projTitle, .detail-close') || el).focus?.();
}
function closeModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
    document.body.classList.remove('modal-open');
}

/* ---------- Ações (data-act) ---------- */
const actions = {
    scroll: id => $(id).scrollIntoView({ behavior: 'smooth' }),
    move: n => goTo(slide + Number(n)),
    go: i => goTo(Number(i)),
    open: () => {
        if (!user) { location.href = 'login.html?motivo=enviar'; return; }
        openModal('formModalOverlay');
    },
    close: () => closeModals(),
    detail: id => showDetail(id),
    filter: value => { filter = value; shown = PAGE; renderVitrine(); },
    more: () => { shown += PAGE; renderVitrine(); },
    clear: () => { filter = 'Todos'; query = ''; $('vitrineSearch').value = ''; shown = PAGE; renderVitrine(); },
    'remove-image': () => setImage(null),
    'remove-pdf': i => { pickedPdfs.splice(Number(i), 1); renderPdfList(); },
    logout: async () => {
        const { error } = await supabaseClient.auth.signOut();
        if (error) throw error;
        location.reload();
    },
    delete: id => deleteProject(id),
    download: documentId => {
        const doc = projects.flatMap(p => p.articles).find(a => a.id === documentId);
        if (!doc) return toast('Documento não encontrado.', 'error');
        const { data } = supabaseClient.storage.from(BUCKET).getPublicUrl(doc.path);
        window.open(data.publicUrl, '_blank', 'noopener');
    }
};

document.addEventListener('DOMContentLoaded', () => {
    // Eventos registrados antes das consultas ao banco: a interface continua ativa mesmo offline.
    document.addEventListener('click', async e => {
        if (e.target.classList?.contains('modal-overlay')) { closeModals(); return; }
        const el = e.target.closest('[data-act]');
        if (!el || !actions[el.dataset.act]) return;
        e.preventDefault();
        try { await actions[el.dataset.act](el.dataset.arg, el); }
        catch (error) {
            console.error('Erro na ação:', error);
            toast('Não foi possível concluir esta ação: ' + (error.message || error), 'error');
        }
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModals(); });
    document.addEventListener('error', e => {
        const img = e.target;
        if (img.tagName !== 'IMG') return;
        const fb = img.dataset.fallback || NO_IMG;
        if (!img.src.endsWith(fb)) img.src = fb;
    }, true);

    $('projectForm').addEventListener('submit', submitProject);
    $('projSummary').addEventListener('input', e => { $('summaryCount').textContent = `${e.target.value.length} / 2000`; });
    $('vitrineSearch').addEventListener('input', e => { query = e.target.value; shown = PAGE; renderVitrine(); });

    $('projImage').addEventListener('change', e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        if (imgInvalid(file)) return toast(IMG_MSG, 'error');
        setImage(file);
    });
    $('projArticles').addEventListener('change', e => {
        const files = [...e.target.files];
        e.target.value = '';
        for (const f of files) {
            if (extOf(f.name) !== 'pdf' || f.size > MAX_SIZE) { toast(`"${f.name}" não é permitido. Use PDF de até 10 MB.`, 'error'); continue; }
            if (pickedPdfs.length >= MAX_FILES) { toast(`Envie no máximo ${MAX_FILES} arquivos.`, 'error'); break; }
            if (!pickedPdfs.some(p => p.name === f.name && p.size === f.size)) pickedPdfs.push(f);
        }
        renderPdfList();
    });
    init();
});

/* ---------- Início: visitante, usuário ou administrador ---------- */
async function init() {
    try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (session) {
            const au = session.user;
            const [{ data: profile }, { data: adm }] = await Promise.all([
                supabaseClient.from('profiles').select('name').eq('id', au.id).maybeSingle(),
                supabaseClient.from('admin_users').select('user_id').eq('user_id', au.id).maybeSingle()
            ]);
            user = { id: au.id, email: au.email, name: profile?.name || au.user_metadata?.name || au.email };
            isAdmin = !!adm;
        }
    } catch (error) { console.warn('Sessão não verificada, seguindo como visitante:', error); }
    renderUserMenu();
    try { await loadProjects(); }
    catch (error) {
        console.error(error);
        toast('Não foi possível carregar os projetos: ' + error.message, 'error');
        projects = [];
        renderAll();
    }
}

function renderUserMenu() {
    $('userDisplay').textContent = user ? `Olá, ${user.name}` : '';
    $('userDisplay').classList.toggle('hidden', !user);
    $('logoutBtn').classList.toggle('hidden', !user);
    $('loginBtn').classList.toggle('hidden', !!user);
    $('adminTag').classList.toggle('hidden', !isAdmin);
}

async function loadProjects() {
    const [{ data, error }, { data: profiles, error: profileError }] = await Promise.all([
        supabaseClient.from('projects').select('*, project_documents(*)').order('created_at', { ascending: false }),
        supabaseClient.from('profiles').select('id,name')
    ]);
    if (error) throw error;
    if (profileError) throw profileError;
    const profileById = Object.fromEntries((profiles || []).map(p => [p.id, p]));
    projects = (data || []).map(row => mapProject({ ...row, profiles: profileById[row.user_id] }));
    renderAll();
}

function renderAll() { renderCarousel(); renderVitrine(); }

/* ---------- Envio de projeto ---------- */
function setImage(file) {
    const box = $('imagePreview');
    if (box.dataset.url) URL.revokeObjectURL(box.dataset.url);
    pickedImage = file;
    if (!file) {
        delete box.dataset.url; box.innerHTML = ''; box.classList.add('hidden');
        $('imageName').textContent = 'Nenhuma imagem escolhida';
        return;
    }
    box.dataset.url = URL.createObjectURL(file);
    box.innerHTML = `<img src="${box.dataset.url}" alt="Pré-visualização da imagem escolhida"><button type="button" class="link-btn" data-act="remove-image">Remover imagem</button>`;
    box.classList.remove('hidden');
    $('imageName').textContent = file.name;
}

function renderPdfList() {
    $('fileList').innerHTML = pickedPdfs.map((f, i) =>
        `<li><span class="file-name">${ico('file-pdf')} ${esc(f.name)} <small>${size(f.size)}</small></span><button type="button" class="link-btn" data-act="remove-pdf" data-arg="${i}">Remover</button></li>`
    ).join('');
}

async function submitProject(e) {
    e.preventDefault();
    if (!user) return toast('Entre na sua conta para enviar um projeto.', 'error');
    const v = k => $(k).value.trim();
    // Imagem e pelo menos um artigo PDF são obrigatórios; o link permanece opcional.
    if (!pickedImage) return toast('Escolha uma imagem de capa para continuar.', 'error');
    if (pickedPdfs.length === 0) return toast('Adicione pelo menos um artigo em PDF para continuar.', 'error');
    const link = normalizeUrl(v('projUrl'));
    if (link.error) return toast('O link não parece válido. Exemplos: github.com/usuario/projeto ou https://meusite.com', 'error');

    const payload = {
        user_id: user.id, title: v('projTitle'), category: v('projCategory'),
        project_type: v('projType'), project_url: link.url, image_url: NO_IMG, summary: v('projSummary')
    };
    const submit = e.submitter || $('projectForm').querySelector('[type=submit]');
    submit.disabled = true;
    let imagePath = null;
    try {
        if (pickedImage) {
            const imgName = pickedImage.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            imagePath = `${user.id}/${crypto.randomUUID()}-${imgName}`;
            const { error: imgError } = await supabaseClient.storage.from(IMG_BUCKET).upload(imagePath, pickedImage, {
                cacheControl: '3600', upsert: false, contentType: imgMime(pickedImage.name)
            });
            if (imgError) { imagePath = null; throw imgError; }
            payload.image_url = supabaseClient.storage.from(IMG_BUCKET).getPublicUrl(imagePath).data.publicUrl;
        }
        const { data: project, error: projectError } = await supabaseClient
            .from('projects').insert(payload).select().single();
        if (projectError) {
            if (imagePath) await supabaseClient.storage.from(IMG_BUCKET).remove([imagePath]);
            throw projectError;
        }

        for (const file of pickedPdfs) {
            const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            const path = `${user.id}/${project.id}/${crypto.randomUUID()}-${safeName}`;
            const { error: uploadError } = await supabaseClient.storage.from(BUCKET).upload(path, file, {
                cacheControl: '3600', upsert: false, contentType: 'application/pdf'
            });
            if (uploadError) throw uploadError;
            const { error: docError } = await supabaseClient.from('project_documents').insert({
                project_id: project.id, user_id: user.id, file_name: file.name, file_path: path, file_size: file.size
            });
            if (docError) {
                await supabaseClient.storage.from(BUCKET).remove([path]);
                throw docError;
            }
        }

        toast('Projeto publicado na vitrine!', 'ok');
        $('projectForm').reset();
        setImage(null); pickedPdfs = []; renderPdfList();
        $('summaryCount').textContent = '0 / 2000';
        closeModals();
        slide = 0; filter = 'Todos'; query = ''; $('vitrineSearch').value = ''; shown = PAGE;
        await loadProjects();
        actions.scroll('vitrineSection');
    } catch (error) {
        console.error(error);
        toast('Não foi possível publicar o projeto: ' + error.message + '. Se ele foi criado antes do erro, confira a vitrine antes de tentar de novo.', 'error');
        await loadProjects().catch(() => {});
    } finally {
        submit.disabled = false;
    }
}

async function deleteProject(id) {
    const project = projects.find(p => p.id === id);
    if (!project || !canDelete(project)) return toast('Você só pode apagar os seus próprios projetos.', 'error');
    const alheio = project.userId !== user.id;
    if (!confirm(alheio
        ? `Apagar o projeto "${project.title}" de ${project.author}? Esta ação não pode ser desfeita.`
        : 'Tem certeza que deseja remover este projeto da vitrine?')) return;
    try {
        const paths = project.articles.map(a => a.path);
        if (paths.length) {
            const { error: storageError } = await supabaseClient.storage.from(BUCKET).remove(paths);
            if (storageError) throw storageError;
        }
        const { error } = await supabaseClient.from('projects').delete().eq('id', id);
        if (error) throw error;
        const imgPath = imagePathFromUrl(project.img);
        if (imgPath) await supabaseClient.storage.from(IMG_BUCKET).remove([imgPath]);
        closeModals();
        toast('Projeto removido.', 'ok');
        await loadProjects();
    } catch (error) {
        toast('Não foi possível remover o projeto: ' + error.message, 'error');
    }
}

/* ---------- Peças de interface ---------- */
const tagsHtml = p => `<div class="slide-tags"><span class="badge badge-curso">${esc(p.category)}</span><span class="badge badge-tipo">${esc(p.type)}</span></div>`;
const articleBtns = p => p.articles.map(a => `
    <button type="button" class="btn-article" data-act="download" data-arg="${esc(a.id)}" title="${esc(a.name)}">
        ${ico('download')}<span>${esc(a.name)}</span> <small>${size(a.size)}</small>
    </button>`).join('');
const safeLink = p => (/^https?:\/\//i.test(p.url) ? esc(p.url) : '');
const linkBtn = p => (safeLink(p) ? `<a href="${safeLink(p)}" target="_blank" rel="noopener noreferrer" class="btn-visit-project">${ico('arrow-up-right-from-square')} Acessar projeto</a>` : '');
const deleteBtn = p => (canDelete(p) ? `<button type="button" class="delete-project-btn" data-act="delete" data-arg="${esc(p.id)}">${ico('trash-can')} Apagar</button>` : '');

/* Janela de detalhes */
function showDetail(id) {
    const p = projects.find(x => x.id === id);
    if (!p) return;
    const arts = articleBtns(p);
    $('detailBody').innerHTML = `
        <div class="detail-img"><img src="${esc(p.img)}" alt="Imagem do projeto ${esc(p.title)}"></div>
        <div class="detail-info">
            ${tagsHtml(p)}
            <h3 id="detailTitle">${esc(p.title)}</h3>
            <p class="detail-meta">Por <strong>${esc(p.author)}</strong>${p.created ? ` · publicado em ${fmtDate(p.created)}` : ''}</p>
            <p class="detail-summary">${esc(p.summary)}</p>
            ${arts && `<div class="slide-articles"><span class="slide-articles-label">${ico('file-pdf')} Artigos</span>${arts}</div>`}
            <div class="slide-actions">${linkBtn(p)}${deleteBtn(p)}</div>
        </div>`;
    openModal('detailOverlay');
}

/* Carrossel (destaques: os mais recentes) */
function slideHtml(p) {
    const arts = articleBtns(p);
    return `
        <article class="slide">
            <div class="slide-img"><img src="${esc(p.img)}" alt="Imagem do projeto ${esc(p.title)}"></div>
            <div class="slide-info">
                ${tagsHtml(p)}
                <h4>${esc(p.title)}</h4>
                <p>${esc(p.summary)}</p>
                ${arts && `<div class="slide-articles"><span class="slide-articles-label">${ico('file-pdf')} Artigos</span>${arts}</div>`}
                <div class="slide-footer-row">
                    <div class="author">${ico('user')} <span>Autor: ${esc(p.author)}</span></div>
                    <div class="slide-actions">
                        <button type="button" class="btn-article" data-act="detail" data-arg="${esc(p.id)}">Ver detalhes</button>
                        ${linkBtn(p)}${deleteBtn(p)}
                    </div>
                </div>
            </div>
        </article>`;
}

function renderCarousel() {
    const list = featured();
    $('carouselSlides').innerHTML = list.map(slideHtml).join('') ||
        '<div class="slide slide-empty"><p>Nenhum projeto na vitrine ainda. Use "Enviar projeto" para publicar o primeiro.</p></div>';
    $('carouselDots').innerHTML = list.map((_, i) => `<div class="dot" data-act="go" data-arg="${i}"></div>`).join('');
    if (slide >= list.length) slide = 0;
    goTo(slide);
}

function goTo(i) {
    const n = featured().length;
    if (!n) return;
    slide = (i + n) % n;
    $('carouselSlides').style.transform = `translateX(${-slide * 100}%)`;
    document.querySelectorAll('.dot').forEach((d, k) => d.classList.toggle('active', k === slide));
}

/* Vitrine: todos os projetos, com busca e filtro por área/curso */
function cardHtml(p) {
    const n = p.articles.length;
    return `
        <article class="pcard">
            <div class="pcard-img"><img src="${esc(p.img)}" alt="" loading="lazy"></div>
            <div class="pcard-body">
                ${tagsHtml(p)}
                <h4><button type="button" class="pcard-link" data-act="detail" data-arg="${esc(p.id)}">${esc(p.title)}</button></h4>
                <p>${esc(p.summary)}</p>
                <div class="pcard-foot">
                    <span class="author">${ico('user')} <span>${esc(p.author)}</span></span>
                    ${n ? `<span class="pcard-docs">${ico('file-pdf')} ${n} PDF${n > 1 ? 's' : ''}</span>` : ''}
                </div>
            </div>
        </article>`;
}

function renderVitrine() {
    const total = projects.length;
    $('vitrineCount').textContent = total
        ? `${total} ${total === 1 ? 'projeto publicado' : 'projetos publicados'} pelos estudantes do campus.`
        : 'Ainda não há projetos publicados.';
    $('vitrineToolbar').classList.toggle('hidden', !total);

    const cats = [...CATEGORIES.filter(c => projects.some(p => p.category === c)),
        ...new Set(projects.map(p => p.category).filter(c => !CATEGORIES.includes(c)))];
    if (filter !== 'Todos' && !cats.includes(filter)) filter = 'Todos';
    $('vitrineChips').innerHTML = ['Todos', ...cats].map(c => {
        const count = c === 'Todos' ? total : projects.filter(p => p.category === c).length;
        return `<button type="button" class="chip${c === filter ? ' active' : ''}" data-act="filter" data-arg="${esc(c)}" aria-pressed="${c === filter}">${esc(c)} <span>${count}</span></button>`;
    }).join('');

    const q = plain(query);
    const list = projects.filter(p =>
        (filter === 'Todos' || p.category === filter) &&
        (!q || plain(`${p.title} ${p.summary} ${p.author} ${p.category} ${p.type}`).includes(q)));

    $('vitrineGrid').innerHTML = list.slice(0, shown).map(cardHtml).join('');
    const empty = $('vitrineEmpty');
    empty.classList.toggle('hidden', list.length > 0);
    empty.innerHTML = !total
        ? `<p>Nenhum projeto por aqui ainda.</p><button type="button" class="btn btn-primary" data-act="open">Enviar o primeiro projeto</button>`
        : `<p>Nenhum projeto encontrado com esses filtros.</p><button type="button" class="btn btn-secondary" data-act="clear">Limpar filtros</button>`;
    $('vitrineMore').classList.toggle('hidden', list.length <= shown);
}
