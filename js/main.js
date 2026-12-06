/* SDPI - IFPA Campus Óbidos | dados compartilhados via Supabase */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const size = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fmtDate = iso => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '');
const ico = id => `<svg class="ico" aria-hidden="true"><use href="#i-${id}"/></svg>`;

const BUCKET = 'sdpi-documents', IMG_BUCKET = 'sdpi-images';
const ALLOWED_EMAIL_DOMAIN = 'ifpa.edu.br';
const ALLOWED_EXCEPTION_EMAILS = ['reanmarcio53@gmail.com'];
const isAllowedInstitutionalEmail = email => {
    const value = String(email || '').trim().toLowerCase();
    if (ALLOWED_EXCEPTION_EMAILS.includes(value)) return true;
    const parts = value.split('@');
    return parts.length === 2 && parts[0].length > 0 && parts[1] === ALLOWED_EMAIL_DOMAIN;
};
const MAX_SIZE = 10 * 1024 * 1024, MAX_FILES = 5, MAX_IMG = 5 * 1024 * 1024;
const IMG_EXTS = ['jpg', 'jpeg', 'png'];
const NO_IMG = 'img/sem-imagem.svg';
const CATEGORIES = ['Informática', 'TADS', 'Meio Ambiente', 'Agropecuária', 'Floresta', 'LEDOC', 'Outro'];
const FEATURED = 3, PAGE = 9;   // carrossel = os 3 projetos mais visualizados
const IMG_MSG = 'A imagem precisa ser JPG ou PNG de até 5 MB.';

const extOf = name => String(name).split('.').pop().toLowerCase();
const imgMime = name => (extOf(name) === 'png' ? 'image/png' : 'image/jpeg');
const imgInvalid = f => !IMG_EXTS.includes(extOf(f.name)) || f.size > MAX_IMG;
/* PDFs que ficam dentro do próprio site (pasta docs/) em vez do Storage do Supabase. */
const isLocalDoc = path => /^docs\//.test(String(path || ''));
const imagePathFromUrl = url => {
    const m = String(url || '').match(/\/storage\/v1\/object\/public\/sdpi-images\/(.+)$/);
    return m ? decodeURIComponent(m[1]) : null;
};

/* Aceita links com ou sem https://, só http/https, e devolve o endereço normalizado. */
/* ---------- Estado ---------- */
let user = null, isAdmin = false, slide = 0, projects = [];
let filter = 'Todos', query = '', shown = PAGE;
let pickedImage = null, pickedPdfs = [];
let editingProject = null, existingArticles = [], removedArticles = [];

/* Carrossel: os 3 mais visualizados (empate: o mais recente primeiro) */
const featured = () => [...projects]
    .sort((a, b) => b.views - a.views || new Date(b.created) - new Date(a.created))
    .slice(0, FEATURED);
const canEdit = p => !!user && (p.userId === user.id || isAdmin);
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
        views: Number(row.views || 0),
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

function resetProjectFormMode() {
    editingProject = null;
    existingArticles = [];
    removedArticles = [];
    $('projectForm').reset();
    setImage(null);
    pickedPdfs = [];
    renderPdfList();
    $('summaryCount').textContent = '0 / 2000';
    $('formTitle').textContent = 'Enviar projeto';
    $('formSubtitle').textContent = 'Preencha todos os campos para publicar na vitrine.';
    $('formSubmitBtn').textContent = 'Publicar na vitrine';
    $('pdfHint').textContent = 'Obrigatório: 1 a 5 arquivos PDF de até 10 MB cada';
}

function openCreateModal() {
    resetProjectFormMode();
    openModal('formModalOverlay');
}

function openEditModal(id) {
    const p = projects.find(x => x.id === id);
    if (!p || !canEdit(p)) return toast('Você só pode editar os seus próprios projetos.', 'error');

    closeModals();
    resetProjectFormMode();
    editingProject = p;
    existingArticles = p.articles.map(a => ({ ...a }));
    removedArticles = [];

    $('formTitle').textContent = 'Editar projeto';
    $('formSubtitle').textContent = 'Atualize as informações, a capa ou os artigos em PDF do seu projeto.';
    $('formSubmitBtn').textContent = 'Salvar alterações';
    $('pdfHint').textContent = 'Mantenha ou adicione PDFs (total de 1 a 5 arquivos de até 10 MB cada)';

    $('projTitle').value = p.title;
    $('projCategory').value = p.category;
    $('projType').value = p.type;
    $('projSummary').value = p.summary;
    $('summaryCount').textContent = `${p.summary.length} / 2000`;

    if (p.img && p.img !== NO_IMG) {
        const box = $('imagePreview');
        box.innerHTML = `<img src="${esc(p.img)}" alt="Capa atual do projeto"><span class="form-hint">Capa atual (selecione outra imagem apenas se desejar trocar)</span>`;
        box.classList.remove('hidden');
        $('imageName').textContent = 'Capa atual mantida';
    }

    renderPdfList();
    openModal('formModalOverlay');
}

/* ---------- Ações (data-act) ---------- */
const actions = {
    scroll: id => $(id).scrollIntoView({ behavior: 'smooth' }),
    move: n => goTo(slide + Number(n)),
    go: i => goTo(Number(i)),
    open: () => {
        if (!user) { location.href = 'login.html?motivo=enviar'; return; }
        openCreateModal();
    },
    edit: id => {
        if (!user) { location.href = 'login.html'; return; }
        openEditModal(id);
    },
    close: () => closeModals(),
    zoom: src => { $('lightboxImg').src = src; $('lightbox').classList.remove('hidden'); },
    'close-zoom': () => $('lightbox').classList.add('hidden'),
    detail: id => showDetail(id),
    filter: value => { filter = value; shown = PAGE; renderVitrine(); },
    more: () => { shown += PAGE; renderVitrine(); },
    clear: () => { filter = 'Todos'; query = ''; $('vitrineSearch').value = ''; shown = PAGE; renderVitrine(); },
    'remove-image': () => {
        setImage(null);
        if (editingProject && editingProject.img && editingProject.img !== NO_IMG) {
            const box = $('imagePreview');
            box.innerHTML = `<img src="${esc(editingProject.img)}" alt="Capa atual do projeto"><span class="form-hint">Capa atual mantida</span>`;
            box.classList.remove('hidden');
            $('imageName').textContent = 'Capa atual mantida';
        }
    },
    'remove-pdf': i => { pickedPdfs.splice(Number(i), 1); renderPdfList(); },
    'remove-existing-pdf': i => {
        const idx = Number(i);
        const [removed] = existingArticles.splice(idx, 1);
        if (removed) removedArticles.push(removed);
        renderPdfList();
    },
    logout: async () => {
        const { error } = await supabaseClient.auth.signOut();
        if (error) throw error;
        location.reload();
    },
    delete: id => deleteProject(id),
    download: documentId => {
        const doc = projects.flatMap(p => p.articles).find(a => a.id === documentId);
        if (!doc) return toast('Documento não encontrado.', 'error');
        const url = isLocalDoc(doc.path) ? doc.path : supabaseClient.storage.from(BUCKET).getPublicUrl(doc.path).data.publicUrl;
        window.open(url, '_blank', 'noopener');
    }
};

document.addEventListener('DOMContentLoaded', () => {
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
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (!$('lightbox').classList.contains('hidden')) { $('lightbox').classList.add('hidden'); return; }
        closeModals();
    });
    $('lightbox').addEventListener('click', () => $('lightbox').classList.add('hidden'));

    /* Menu do celular (botão com três risquinhos) */
    const header = document.querySelector('header');
    const navToggle = $('navToggle');
    const setNav = open => {
        header.classList.toggle('nav-open', open);
        navToggle.setAttribute('aria-expanded', String(open));
        navToggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    };
    navToggle.addEventListener('click', () => setNav(!header.classList.contains('nav-open')));
    document.querySelector('nav').addEventListener('click', e => { if (e.target.closest('a')) setNav(false); });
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
            if (existingArticles.length + pickedPdfs.length >= MAX_FILES) { toast(`Envie no máximo ${MAX_FILES} arquivos.`, 'error'); break; }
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
        if (session && !isAllowedInstitutionalEmail(session.user?.email)) {
            await supabaseClient.auth.signOut();
            toast('O acesso à área de usuário é permitido somente com e-mail institucional @ifpa.edu.br.', 'error');
        } else if (session) {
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
    let viewsById = {};
    try {
        const { data: stats } = await supabaseClient.from('project_stats').select('project_id,views');
        viewsById = Object.fromEntries((stats || []).map(r => [r.project_id, r.views]));
    } catch (statsError) {
        console.warn('Não foi possível carregar as visualizações:', statsError);
    }
    projects = (data || []).map(row => mapProject({ ...row, profiles: profileById[row.user_id], views: viewsById[row.id] }));
    renderAll();
}

function renderAll() { renderCarousel(); renderVitrine(); }

/* ---------- Envio e edição de projeto ---------- */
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
    const existingHtml = existingArticles.map((a, i) =>
        `<li><span class="file-name">${ico('file-pdf')} ${esc(a.name)} <small>${size(a.size)} · atual</small></span><button type="button" class="link-btn" data-act="remove-existing-pdf" data-arg="${i}">Remover</button></li>`
    ).join('');
    const newHtml = pickedPdfs.map((f, i) =>
        `<li><span class="file-name">${ico('file-pdf')} ${esc(f.name)} <small>${size(f.size)}</small></span><button type="button" class="link-btn" data-act="remove-pdf" data-arg="${i}">Remover</button></li>`
    ).join('');
    $('fileList').innerHTML = existingHtml + newHtml;
}

async function submitProject(e) {
    e.preventDefault();
    if (!user) return toast('Entre na sua conta para enviar um projeto.', 'error');
    const v = k => $(k).value.trim();

    if (editingProject) {
        return saveEditedProject(e);
    }

    // Imagem e pelo menos um artigo PDF são obrigatórios; o link permanece opcional.
    if (!pickedImage) return toast('Escolha uma imagem de capa para continuar.', 'error');
    if (pickedPdfs.length === 0) return toast('Adicione pelo menos um artigo em PDF para continuar.', 'error');

    const payload = {
        user_id: user.id, title: v('projTitle'), category: v('projCategory'),
        project_type: v('projType'), image_url: NO_IMG, summary: v('projSummary')
    };
    const submit = e.submitter || $('formSubmitBtn');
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
        resetProjectFormMode();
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

async function saveEditedProject(e) {
    const project = editingProject;
    if (!project || !canEdit(project)) return toast('Você não tem permissão para editar este projeto.', 'error');

    const v = k => $(k).value.trim();
    const totalPdfs = existingArticles.length + pickedPdfs.length;
    if (totalPdfs === 0) return toast('O projeto precisa ter pelo menos um artigo em PDF.', 'error');
    if (totalPdfs > MAX_FILES) return toast(`O projeto pode ter no máximo ${MAX_FILES} arquivos PDF.`, 'error');


    const submit = e.submitter || $('formSubmitBtn');
    submit.disabled = true;
    const uploaded = [];            // { bucket, path } enviados nesta edição (para desfazer se algo falhar)
    const newDocs = [];
    let newImagePath = null;
    const oldImagePath = imagePathFromUrl(project.img);
    const cleanup = () => Promise.all(uploaded.map(u => supabaseClient.storage.from(u.bucket).remove([u.path]).catch(() => {})));

    try {
        // pasta do autor do projeto (o admin também envia na pasta do autor, permitido pelo banco)
        const folder = project.userId;
        let finalImageUrl = project.img;
        if (pickedImage) {
            const imgName = pickedImage.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            newImagePath = `${folder}/${crypto.randomUUID()}-${imgName}`;
            const { error: imgError } = await supabaseClient.storage.from(IMG_BUCKET).upload(newImagePath, pickedImage, {
                cacheControl: '3600', upsert: false, contentType: imgMime(pickedImage.name)
            });
            if (imgError) throw imgError;
            uploaded.push({ bucket: IMG_BUCKET, path: newImagePath });
            finalImageUrl = supabaseClient.storage.from(IMG_BUCKET).getPublicUrl(newImagePath).data.publicUrl;
        }

        for (const file of pickedPdfs) {
            const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            const path = `${folder}/${project.id}/${crypto.randomUUID()}-${safeName}`;
            const { error: uploadError } = await supabaseClient.storage.from(BUCKET).upload(path, file, {
                cacheControl: '3600', upsert: false, contentType: 'application/pdf'
            });
            if (uploadError) throw uploadError;
            uploaded.push({ bucket: BUCKET, path });
            newDocs.push({ project_id: project.id, user_id: project.userId, file_name: file.name, file_path: path, file_size: file.size });
        }

        // Atualiza o projeto e confere se o banco realmente gravou (sem permissão, o banco devolve 0 linhas, sem erro).
        const { data: updated, error: updateError } = await supabaseClient.from('projects').update({
            title: v('projTitle'), category: v('projCategory'), project_type: v('projType'),
            image_url: finalImageUrl, summary: v('projSummary')
        }).eq('id', project.id).select('id');
        if (updateError) throw updateError;
        if (!updated || updated.length === 0) throw new Error('o banco não autorizou a alteração deste projeto.');

        if (newDocs.length) {
            const { error: docsError } = await supabaseClient.from('project_documents').insert(newDocs);
            if (docsError) throw docsError;
        }

        // Só agora remove o que saiu (se algo aqui falhar, o projeto já está salvo e íntegro).
        for (const doc of removedArticles) {
            const { error: delDocError } = await supabaseClient.from('project_documents').delete().eq('id', doc.id);
            if (delDocError) { console.warn('Não foi possível remover um PDF:', delDocError); continue; }
            if (!isLocalDoc(doc.path)) await supabaseClient.storage.from(BUCKET).remove([doc.path]).catch(() => {});
        }
        if (newImagePath && oldImagePath) await supabaseClient.storage.from(IMG_BUCKET).remove([oldImagePath]).catch(() => {});

        toast('Projeto atualizado com sucesso!', 'ok');
        resetProjectFormMode();
        closeModals();
        await loadProjects();
    } catch (error) {
        console.error(error);
        await cleanup();
        toast('Não foi possível salvar as alterações: ' + error.message, 'error');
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
        // 1º o registro no banco (e confirma que foi apagado); só depois limpa os arquivos.
        const { data: apagados, error } = await supabaseClient.from('projects').delete().eq('id', id).select('id');
        if (error) throw error;
        if (!apagados || apagados.length === 0) throw new Error('o banco não autorizou a exclusão.');

        const paths = project.articles.map(a => a.path).filter(path => !isLocalDoc(path));
        if (paths.length) await supabaseClient.storage.from(BUCKET).remove(paths).catch(() => {});
        const imgPath = imagePathFromUrl(project.img);
        if (imgPath) await supabaseClient.storage.from(IMG_BUCKET).remove([imgPath]).catch(() => {});
        closeModals();
        toast('Projeto removido.', 'ok');
        await loadProjects();
    } catch (error) {
        toast('Não foi possível remover o projeto: ' + error.message, 'error');
    }
}

/* ---------- Peças de interface ---------- */
const viewsLabel = n => `${n} ${n === 1 ? 'visualização' : 'visualizações'}`;
const tagsHtml = p => `<div class="slide-tags"><span class="badge badge-curso">${esc(p.category)}</span><span class="badge badge-tipo">${esc(p.type)}</span></div>`;
const articleBtns = p => p.articles.map(a => `
    <button type="button" class="btn-article" data-act="download" data-arg="${esc(a.id)}" title="${esc(a.name)}">
        ${ico('download')}<span>${esc(a.name)}</span> <small>${size(a.size)}</small>
    </button>`).join('');
const editBtn = p => (canEdit(p) ? `<button type="button" class="edit-project-btn" data-act="edit" data-arg="${esc(p.id)}">${ico('pen')} Editar</button>` : '');
const deleteBtn = p => (canDelete(p) ? `<button type="button" class="delete-project-btn" data-act="delete" data-arg="${esc(p.id)}">${ico('trash-can')} Apagar</button>` : '');

/* Visualizações: contam ao abrir os detalhes, no máximo 1x por dia por visitante e projeto.
   O banco faz a conferência de verdade (hash do visitante, robôs e limite por IP); aqui só evitamos
   pedidos repetidos. O próprio autor não conta. */
const VIEW_COOLDOWN = 24 * 60 * 60 * 1000;
function visitorId() {
    try {
        let id = localStorage.getItem('sdpi_visitor');
        if (!id || id.length < 16) {
            id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
                : Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join('');
            localStorage.setItem('sdpi_visitor', id);
        }
        return id;
    } catch (e) {
        return null;   // sem armazenamento: o banco usa IP + navegador
    }
}
async function registerView(p) {
    if (user && p.userId === user.id) return;
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem('sdpi_views') || '{}'); } catch (e) { seen = {}; }
    if (Date.now() - (seen[p.id] || 0) < VIEW_COOLDOWN) return;
    try {
        const { error } = await supabaseClient.rpc('register_project_view', { p_project: p.id, p_visitor: visitorId() });
        if (error) throw error;
        seen[p.id] = Date.now();
        try { localStorage.setItem('sdpi_views', JSON.stringify(seen)); } catch (e) { /* tudo bem */ }
        p.views += 1;
        document.querySelectorAll(`[data-views="${p.id}"]`).forEach(el => { el.textContent = viewsLabel(p.views); });
    } catch (viewError) {
        console.warn('Não foi possível registrar a visualização:', viewError);
    }
}

/* Janela de detalhes */
function showDetail(id) {
    const p = projects.find(x => x.id === id);
    if (!p) return;
    const arts = articleBtns(p);
    const hasImg = p.img && p.img !== NO_IMG;
    $('detailBody').innerHTML = `
        <div class="detail-media">
            <button type="button" class="detail-frame" ${hasImg ? `data-act="zoom" data-arg="${esc(p.img)}" title="Clique para ampliar"` : 'tabindex="-1" style="cursor:default"'}>
                <img src="${esc(p.img)}" alt="Imagem do projeto ${esc(p.title)}">
            </button>
            ${hasImg ? `<button type="button" class="detail-zoom" data-act="zoom" data-arg="${esc(p.img)}">${ico('search')} Ampliar imagem</button>` : ''}
        </div>
        <div class="detail-info">
            ${tagsHtml(p)}
            <h3 id="detailTitle">${esc(p.title)}</h3>
            <p class="detail-meta">
                <span class="meta-item">${ico('user')} Por <strong>${esc(p.author)}</strong></span>
                ${p.created ? `<span class="meta-item">Publicado em ${fmtDate(p.created)}</span>` : ''}
                <span class="meta-item views">${ico('eye')} <span data-views="${esc(p.id)}">${viewsLabel(p.views)}</span></span>
            </p>
            <div class="detail-section">
                <span class="detail-label">Resumo</span>
                <p class="detail-summary">${esc(p.summary)}</p>
            </div>
            ${arts && `<div class="slide-articles"><span class="slide-articles-label">${ico('file-pdf')} Artigos</span>${arts}</div>`}
            <div class="slide-actions">${editBtn(p)}${deleteBtn(p)}</div>
        </div>`;
    openModal('detailOverlay');
    registerView(p);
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
                        <span class="views" title="Visualizações">${ico('eye')} <span data-views="${esc(p.id)}">${viewsLabel(p.views)}</span></span>
                        <button type="button" class="btn-article" data-act="detail" data-arg="${esc(p.id)}">Ver detalhes</button>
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
                <div class="pcard-meta"><span class="views" title="Visualizações">${ico('eye')} <span data-views="${esc(p.id)}">${viewsLabel(p.views)}</span></span>${editBtn(p)}</div>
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
