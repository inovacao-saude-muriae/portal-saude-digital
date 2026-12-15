'use client';

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { 
  Plus, 
  Trash2, 
  Upload, 
  Loader2, 
  CheckCircle2, 
  ArrowLeft, 
  ShieldCheck, 
  PawPrint,
  Pencil,
  XCircle,
  Search,
  ImageOff,
  ClipboardList,
  ChevronDown,
  ChevronUp,
  HeartHandshake,
  RotateCcw,
  CalendarCheck
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { API_CONFIG, buildApiUrl } from '@/lib/config';
import { CARGOS_CCZ } from '@/lib/authAdmin';
import {
  cabecalhosAdmin,
  cabecalhosSupabaseAdmin,
  ROTULO_STATUS,
  statusDoAnimal,
  formatarDataAdocao
} from '@/lib/sessaoAdmin';
import { useUI } from '@/components/UIFeedback';
import styles from './AdminAdocao.module.css';

const FILTROS_STATUS = [
  { valor: 'todos', rotulo: 'Todos os animais' },
  { valor: 'disponivel', rotulo: 'Disponíveis' },
  { valor: 'adotado', rotulo: 'Adotados' }
];

export default function AdminAdocaoPage() {
  const router = useRouter();
  const { notificar, confirmar } = useUI();

  const [animais, setAnimais] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [msgSucesso, setMsgSucesso] = useState('');

  // ESTADO PARA PESQUISA NA LISTA
  const [buscaAnimal, setBuscaAnimal] = useState('');

  // FILTRO POR STATUS DE ADOÇÃO (todos | disponivel | adotado)
  const [filtroStatus, setFiltroStatus] = useState('todos');

  // ANIMAL COM ALTERAÇÃO DE STATUS EM ANDAMENTO
  const [animalEmProcesso, setAnimalEmProcesso] = useState(null);

  // ESTADO PARA CONTROLAR A EDIÇÃO DE UM ANIMAL
  const [animalEmEdicao, setAnimalEmEdicao] = useState(null);

  const [novoAnimal, setNovoAnimal] = useState({
    idAnimal: '',
    nome: '',
    especie: 'Cachorro',
    sexo: 'macho',
    filhote: 'false',
    descricao: ''
  });

  const [arquivoFoto, setArquivoFoto] = useState(null);
  const [previewFoto, setPreviewFoto] = useState('');

  // SOLICITAÇÕES DE ADOÇÃO (por animal)
  const [solicitacoes, setSolicitacoes] = useState([]);
  const [animalExpandido, setAnimalExpandido] = useState(null);

  // 1. VERIFICAÇÃO DE PERMISSÃO
  useEffect(() => {
    const token = localStorage.getItem('auth_token');
    if (!token) {
      router.push('/admin/login');
      return;
    }

    const savedUser = localStorage.getItem('user_info');
    if (savedUser) {
      try {
        const user = JSON.parse(savedUser);
        const cargo = user?.cargo ? user.cargo.toLowerCase() : 'admin';

        // Esta checagem é só para não exibir a tela; quem autoriza de fato é
        // o servidor (exigirAdministrador) e o RLS do banco.
        if (!CARGOS_CCZ.includes(cargo)) {
          notificar('erro', 'Acesso negado: você não possui permissão para acessar o módulo do CCZ.');
          router.push('/admin');
        }
      } catch (e) {
        console.error('Erro ao validar permissões:', e);
      }
    }
  }, [router, notificar]);

  // SESSÃO REALMENTE EXPIRADA (só a API pode dizer isso: HTTP 401 na rota
  // administrativa). Limpa o que o login gravou e volta para a tela de entrada.
  const encerrarSessaoExpirada = async () => {
    notificar('erro', 'Sua sessão expirou. Entre novamente para continuar.');
    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.error('Erro ao encerrar sessão:', e);
    }
    localStorage.removeItem('auth_token');
    localStorage.removeItem('user_info');
    window.dispatchEvent(new Event('auth-changed'));
    router.push('/admin/login');
  };

  // 2. CARREGAMENTO INICIAL DOS ANIMAIS
  //    Usa a API administrativa (com token): devolve TODOS os status.
  useEffect(() => {
    let montado = true;

    async function carregarAnimais() {
      setCarregando(true);
      try {
        const res = await fetch(
          buildApiUrl(API_CONFIG.ENDPOINTS.ANIMAIS, { admin: 1, _t: Date.now() }),
          { headers: cabecalhosAdmin(), cache: 'no-store' }
        );
        const data = await res.json();

        if (res.status === 401) {
          router.push('/admin/login');
          return;
        }
        if (!res.ok || data.status !== 'success') {
          throw new Error(data.message || 'Erro ao buscar animais.');
        }

        if (montado) setAnimais(data.animais || []);
      } catch (err) {
        console.error('Erro ao buscar animais:', err);
        if (montado) notificar('erro', 'Não foi possível carregar os animais: ' + err.message);
      } finally {
        if (montado) setCarregando(false);
      }
    }

    carregarAnimais();

    return () => {
      montado = false;
    };
  }, [router, notificar]); // Array vazio garante que roda apenas 1 vez ao carregar

  // CARREGA AS SOLICITAÇÕES DE ADOÇÃO (para exibir por animal)
  useEffect(() => {
    let montado = true;

    async function carregarSolicitacoes() {
      try {
        const res = await fetch(
          buildApiUrl(API_CONFIG.ENDPOINTS.ADOCAO_SOLICITACOES, { _t: Date.now() }),
          { headers: cabecalhosAdmin(), cache: 'no-store' }
        );
        const data = await res.json();
        if (montado && data.status === 'success') {
          setSolicitacoes(data.solicitacoes || []);
        }
      } catch (err) {
        console.error('Erro ao carregar solicitações de adoção:', err);
      }
    }

    carregarSolicitacoes();

    return () => {
      montado = false;
    };
  }, []);

  // Retorna as solicitações feitas para um animal específico
  const solicitacoesDoAnimal = (animal) => {
    return solicitacoes.filter((s) => {
      const porId = s.animal_id && animal.id && String(s.animal_id) === String(animal.id);
      const porNome = s.animal_nome && animal.nome &&
        s.animal_nome.toLowerCase().trim() === animal.nome.toLowerCase().trim();
      return porId || porNome;
    });
  };

  // FUNÇÃO AUXILIAR PARA RECARREGAR A LISTA APÓS SALVAR/EXCLUIR
  const recarregarLista = async () => {
    try {
      const res = await fetch(
        buildApiUrl(API_CONFIG.ENDPOINTS.ANIMAIS, { admin: 1, _t: Date.now() }),
        { headers: cabecalhosAdmin(), cache: 'no-store' }
      );
      const data = await res.json();
      if (res.ok && data.status === 'success') {
        setAnimais(data.animais || []);
      }
    } catch (err) {
      console.error('Erro ao recarregar lista:', err);
    }
  };

  const handleFotoChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setArquivoFoto(file);
      setPreviewFoto(URL.createObjectURL(file));
    }
  };

  // UPLOAD DA FOTO PARA O BUCKET 'ccz' NO SUPABASE STORAGE
  const uploadFotoAnimal = async (file) => {
    const fileExt = file.name.split('.').pop();
    const fileName = `animal_${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExt}`;
    const filePath = `${fileName}`;
    const tokenAdmin = (await cabecalhosSupabaseAdmin()).Authorization || '';

    const { error: uploadError } = await supabase.storage
      .from('ccz')
      .upload(filePath, file, { headers: tokenAdmin ? { Authorization: tokenAdmin } : {} });

    if (uploadError) throw uploadError;

    const { data: publicUrlData } = supabase.storage
      .from('ccz')
      .getPublicUrl(filePath);

    return publicUrlData.publicUrl;
  };

  // INICIAR EDIÇÃO
  const handleIniciarEdicao = (animal) => {
    setAnimalEmEdicao(animal);
    setNovoAnimal({
      idAnimal: animal.id_animal || '',
      nome: animal.nome || '',
      especie: animal.especie || 'Cachorro',
      sexo: animal.sexo || 'macho',
      filhote: String(animal.filhote) === 'true' ? 'true' : 'false',
      descricao: animal.descricao || ''
    });
    
    const fotoExistente = animal.foto || animal.imagemUrl || animal.imagem || '';
    setPreviewFoto(fotoExistente === 'SEM_FOTO' ? '' : fotoExistente);
    setArquivoFoto(null);
    setMsgSucesso('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // CANCELAR EDIÇÃO
  const handleCancelarEdicao = () => {
    setAnimalEmEdicao(null);
    setNovoAnimal({
      idAnimal: '',
      nome: '',
      especie: 'Cachorro',
      sexo: 'macho',
      filhote: 'false',
      descricao: ''
    });
    setArquivoFoto(null);
    setPreviewFoto('');
  };

  // CADASTRAR OU ATUALIZAR ANIMAL
  // A edição do cadastro NUNCA altera o status de adoção: o payload abaixo
  // não contém status_adocao, data_adocao nem adotado_por.
  const handleCadastrarOuEditar = async (e) => {
    e.preventDefault();
    setEnviando(true);

    try {
      const isEditing = !!animalEmEdicao;
      let urlFotoFinal = isEditing
        ? (animalEmEdicao.foto || 'SEM_FOTO')
        : 'SEM_FOTO';

      if (arquivoFoto) {
        urlFotoFinal = await uploadFotoAnimal(arquivoFoto);
      }

      const payload = {
        id_animal: novoAnimal.idAnimal.trim(),
        nome: novoAnimal.nome.trim(),
        especie: novoAnimal.especie,
        sexo: novoAnimal.sexo,
        filhote: novoAnimal.filhote === 'true',
        descricao: novoAnimal.descricao.trim(),
        foto: urlFotoFinal
      };

      // Gravação pela API (servidor valida sessão e cargo). O RLS do banco
      // também aceita o caminho direto com o token do administrador, mas a
      // API é o caminho único e auditável.
      const res = await fetch(buildApiUrl(API_CONFIG.ENDPOINTS.ANIMAIS), {
        method: 'POST',
        headers: cabecalhosAdmin({ 'Content-Type': 'application/json' }),
        cache: 'no-store',
        body: JSON.stringify(
          isEditing
            ? { action: 'UPDATE', id: animalEmEdicao.id, ...payload }
            : payload
        )
      });

      const data = await res.json();

      if (res.status === 401) {
        await encerrarSessaoExpirada();
        return;
      }
      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Erro ao salvar o animal.');
      }

      setMsgSucesso(isEditing ? 'Animal atualizado com sucesso!' : 'Animal cadastrado com sucesso!');
      
      handleCancelarEdicao();
      await recarregarLista();

      setTimeout(() => {
        setMsgSucesso('');
      }, 2500);

    } catch (err) {
      console.error('Erro ao salvar animal:', err);
      notificar('erro', 'Erro ao salvar informações do animal: ' + err.message);
    } finally {
      setEnviando(false);
    }
  };

  // EXCLUIR ANIMAL
  const handleExcluir = async (id, nome) => {
    const confirmou = await confirmar({
      titulo: 'Remover animal',
      mensagem: `Tem certeza que deseja remover o animal "${nome}" da lista de adoção?`,
      textoConfirmar: 'Remover'
    });
    if (!confirmou) return;

    try {
      const res = await fetch(buildApiUrl(API_CONFIG.ENDPOINTS.ANIMAIS, { id }), {
        method: 'DELETE',
        headers: cabecalhosAdmin(),
        cache: 'no-store'
      });
      const data = await res.json();

      if (!res.ok || data.status !== 'success') {
        throw new Error(data.message || 'Erro ao excluir animal.');
      }

      setAnimais((prev) => prev.filter((a) => a.id !== id));
      if (animalEmEdicao?.id === id) handleCancelarEdicao();
    } catch (err) {
      console.error('Erro ao excluir animal:', err);
      notificar('erro', 'Erro ao excluir animal: ' + err.message);
    }
  };

  // ALTERAR O STATUS DE ADOÇÃO (marcar como adotado / disponibilizar)
  const alterarStatus = async (animal, novoStatus) => {
    // Trava contra duplo clique e contra duas ações ao mesmo tempo no mesmo
    // animal. O banco também trava (transação + linha), então uma requisição
    // repetida recebe 409 e não duplica histórico.
    if (animalEmProcesso) return;

    const adotando = novoStatus === 'adotado';

    const confirmou = await confirmar({
      titulo: adotando ? 'Confirmar adoção' : 'Disponibilizar novamente',
      mensagem: adotando
        ? 'Deseja marcar este animal como adotado? Ele deixará de ser exibido na página pública de adoção, mas seu cadastro e suas informações permanecerão armazenados no sistema.'
        : `Deseja disponibilizar "${animal.nome}" novamente para adoção? Ele voltará a aparecer na página pública de adoção.`,
      textoConfirmar: adotando ? 'Confirmar adoção' : 'Disponibilizar novamente',
      textoCancelar: 'Cancelar',
      perigo: adotando
    });
    if (!confirmou) return;

    setAnimalEmProcesso(animal.id);

    try {
      const res = await fetch(buildApiUrl(API_CONFIG.ENDPOINTS.ANIMAIS), {
        method: 'PATCH',
        headers: cabecalhosAdmin({ 'Content-Type': 'application/json' }),
        cache: 'no-store',
        body: JSON.stringify({ id: animal.id, status: novoStatus })
      });

      const data = await res.json();

      if (res.status === 401) {
        await encerrarSessaoExpirada();
        return;
      }
      if (!res.ok || data.status !== 'success') {
        // 403 é cargo sem permissão; 500 é falha do servidor. Nenhum dos dois
        // é sessão expirada: a tela permanece e a mensagem vem da API.
        throw new Error(data.message || 'Erro ao alterar o status de adoção.');
      }

      const animalAtualizado = data.animal;

      setAnimais((prev) =>
        prev.map((a) => (a.id === animal.id ? { ...a, ...animalAtualizado } : a))
      );

      if (animalEmEdicao?.id === animal.id) {
        setAnimalEmEdicao((prev) => ({ ...prev, ...animalAtualizado }));
      }

      notificar(
        'sucesso',
        adotando
          ? `"${animal.nome}" marcado como adotado e retirado do portal público.`
          : `"${animal.nome}" disponibilizado novamente para adoção.`
      );
    } catch (err) {
      console.error('Erro ao alterar status de adoção:', err);
      notificar('erro', err.message);
    } finally {
      setAnimalEmProcesso(null);
    }
  };

  // INDICADORES (contam a base inteira, independente do filtro)
  const totais = useMemo(() => {
    const adotados = animais.filter((a) => statusDoAnimal(a) === 'adotado').length;
    return {
      todos: animais.length,
      disponivel: animais.length - adotados,
      adotado: adotados
    };
  }, [animais]);

  // FILTRAGEM DINÂMICA DA LISTA (pesquisa + status)
  const animaisFiltrados = animais.filter((animal) => {
    if (filtroStatus !== 'todos' && statusDoAnimal(animal) !== filtroStatus) {
      return false;
    }

    const termo = buscaAnimal.toLowerCase().trim();
    if (!termo) return true;

    const nome = (animal.nome || '').toLowerCase();
    const especie = (animal.especie || '').toLowerCase();
    const sexo = (animal.sexo || '').toLowerCase();
    const descricao = (animal.descricao || '').toLowerCase();
    const idade = String(animal.filhote) === 'true' ? 'filhote' : 'adulto';

    return (
      nome.includes(termo) ||
      especie.includes(termo) ||
      sexo.includes(termo) ||
      descricao.includes(termo) ||
      idade.includes(termo)
    );
  });

  return (
    <div className={styles.pageWrapper}>
      <div className={styles.container}>
        
        {/* CABEÇALHO */}
        <div className={styles.headerBar}>
          <div>
            <span className={styles.badgeHeader}>
              <ShieldCheck size={14} /> Gestão CCZ
            </span>
            <h1 className={styles.mainTitle}>Controle de Animais para Adoção</h1>
            <p className={styles.subTitle}>Cadastre, edite, marque como adotado e acompanhe os peludinhos protegidos pelo CCZ.</p>
          </div>
          <Link href="/admin" className={styles.backBtn}>
            <ArrowLeft size={16} /> Voltar ao Painel
          </Link>
        </div>

        {/* ALERTA DE SUCESSO */}
        {msgSucesso && (
          <div className={styles.alertSuccess}>
            <CheckCircle2 size={18} /> {msgSucesso}
          </div>
        )}

        <div className={styles.layoutGrid}>
          {/* COLUNA ESQUERDA: FORMULÁRIO DE CADASTRO / EDIÇÃO */}
          <div className={styles.cardForm}>
            <div className={styles.cardHeaderFlex}>
              <div className={styles.cardTitleGroup}>
                {animalEmEdicao ? <Pencil size={18} color="#008a83" /> : <Plus size={18} color="#008a83" />}
                <h2>{animalEmEdicao ? `Editar: ${animalEmEdicao.nome}` : 'Cadastrar Novo Animal'}</h2>
              </div>

              {animalEmEdicao && (
                <button 
                  type="button" 
                  onClick={handleCancelarEdicao}
                  className={styles.cancelEditBtn}
                >
                  <XCircle size={15} /> Cancelar Edição
                </button>
              )}
            </div>

            {animalEmEdicao && statusDoAnimal(animalEmEdicao) === 'adotado' && (
              <div className={styles.avisoAdotadoForm}>
                <CalendarCheck size={16} />
                <span>
                  Este animal está <strong>adotado</strong>
                  {animalEmEdicao.data_adocao ? ` desde ${formatarDataAdocao(animalEmEdicao.data_adocao)}` : ''}.
                  Editar o cadastro não altera esse status.
                </span>
              </div>
            )}

            <form onSubmit={handleCadastrarOuEditar} className={styles.formContainer}>
              <div className={styles.formRow}>
                <div className={styles.inputGroup}>
                  <label>ID do Animal</label>
                  <input 
                    type="text" 
                    value={novoAnimal.idAnimal}
                    onChange={(e) => setNovoAnimal({ ...novoAnimal, idAnimal: e.target.value })}
                    placeholder="Ex: CCZ-001 (opcional)"
                  />
                </div>
                <div className={styles.inputGroup}>
                  <label>Nome do Animal *</label>
                  <input 
                    type="text" 
                    required 
                    value={novoAnimal.nome}
                    onChange={(e) => setNovoAnimal({ ...novoAnimal, nome: e.target.value })}
                    placeholder="Ex: Paçoca"
                  />
                </div>
              </div>

              <div className={styles.formRow}>
                <div className={styles.inputGroup}>
                  <label>Espécie *</label>
                  <select 
                    value={novoAnimal.especie}
                    onChange={(e) => setNovoAnimal({ ...novoAnimal, especie: e.target.value })}
                  >
                    <option value="Cachorro">Cachorro</option>
                    <option value="Gato">Gato</option>
                  </select>
                </div>

                <div className={styles.inputGroup}>
                  <label>Sexo *</label>
                  <select 
                    value={novoAnimal.sexo}
                    onChange={(e) => setNovoAnimal({ ...novoAnimal, sexo: e.target.value })}
                  >
                    <option value="macho">Macho</option>
                    <option value="femea">Fêmea</option>
                  </select>
                </div>
              </div>

              <div className={styles.inputGroup}>
                <label>É Filhote? *</label>
                <select 
                  value={novoAnimal.filhote}
                  onChange={(e) => setNovoAnimal({ ...novoAnimal, filhote: e.target.value })}
                >
                  <option value="false">Não (Adulto)</option>
                  <option value="true">Sim (Filhote)</option>
                </select>
              </div>

              <div className={styles.inputGroup}>
                <label>Descrição e Histórico *</label>
                <textarea 
                  rows={4}
                  required
                  value={novoAnimal.descricao}
                  onChange={(e) => setNovoAnimal({ ...novoAnimal, descricao: e.target.value })}
                  placeholder="Informe se é vacinado, castrado, temperamento..."
                />
              </div>

              {/* UPLOAD DA FOTO (OPCIONAL) */}
              <div className={styles.inputGroup}>
                <label>Foto do Animal (Opcional)</label>
                <label className={styles.fileBox}>
                  <Upload size={20} color="#008a83" />
                  <span>{arquivoFoto ? arquivoFoto.name : 'Clique para selecionar a foto'}</span>
                  <input 
                    type="file" 
                    accept="image/*" 
                    onChange={handleFotoChange} 
                    hidden 
                  />
                </label>
              </div>

              {previewFoto && previewFoto !== 'SEM_FOTO' && (
                <div className={styles.previewBox}>
                  <Image 
                    src={previewFoto} 
                    alt="Preview" 
                    width={100} 
                    height={130} 
                    unoptimized 
                    className={styles.previewImg} 
                  />
                </div>
              )}

              <button type="submit" disabled={enviando} className={styles.btnSalvar}>
                {enviando ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : animalEmEdicao ? (
                  'Salvar Alterações'
                ) : (
                  'Cadastrar Animal'
                )}
              </button>
            </form>
          </div>

          {/* COLUNA DIREITA: LISTA DE ANIMAIS JÁ CADASTRADOS */}
          <div className={styles.cardLista}>
            <div className={styles.cardHeaderFlex}>
              <div className={styles.cardTitleGroup}>
                <PawPrint size={18} color="#008a83" />
                <h2>Animais Cadastrados ({animaisFiltrados.length})</h2>
              </div>
            </div>

            {/* INDICADORES POR STATUS */}
            <div className={styles.indicadoresStatus}>
              <button
                type="button"
                onClick={() => setFiltroStatus('todos')}
                className={`${styles.indicadorCard} ${filtroStatus === 'todos' ? styles.indicadorAtivo : ''}`}
              >
                <span className={styles.indicadorNumero}>{totais.todos}</span>
                <span className={styles.indicadorRotulo}>Todos os animais</span>
              </button>
              <button
                type="button"
                onClick={() => setFiltroStatus('disponivel')}
                className={`${styles.indicadorCard} ${styles.indicadorDisponivel} ${filtroStatus === 'disponivel' ? styles.indicadorAtivo : ''}`}
              >
                <span className={styles.indicadorNumero}>{totais.disponivel}</span>
                <span className={styles.indicadorRotulo}>Disponíveis</span>
              </button>
              <button
                type="button"
                onClick={() => setFiltroStatus('adotado')}
                className={`${styles.indicadorCard} ${styles.indicadorAdotado} ${filtroStatus === 'adotado' ? styles.indicadorAtivo : ''}`}
              >
                <span className={styles.indicadorNumero}>{totais.adotado}</span>
                <span className={styles.indicadorRotulo}>Adotados</span>
              </button>
            </div>

            {/* FILTRO POR STATUS */}
            <div className={styles.filtroStatusRow} role="group" aria-label="Filtrar por status de adoção">
              {FILTROS_STATUS.map((f) => (
                <button
                  key={f.valor}
                  type="button"
                  onClick={() => setFiltroStatus(f.valor)}
                  className={`${styles.filtroStatusBtn} ${filtroStatus === f.valor ? styles.filtroStatusAtivo : ''}`}
                  aria-pressed={filtroStatus === f.valor}
                >
                  {f.rotulo}
                </button>
              ))}
            </div>

            {/* BARRA DE PESQUISA EM TEMPO REAL */}
            <div className={styles.searchBoxList}>
              <Search size={18} className={styles.searchIcon} />
              <input
                type="text"
                placeholder="Pesquisar por nome, espécie, sexo..."
                value={buscaAnimal}
                onChange={(e) => setBuscaAnimal(e.target.value)}
                className={styles.searchInputList}
              />
              {buscaAnimal && (
                <button
                  type="button"
                  className={styles.clearSearchBtn}
                  onClick={() => setBuscaAnimal('')}
                >
                  ✕
                </button>
              )}
            </div>

            {carregando ? (
              <div className={styles.loadingBox}>
                <Loader2 size={24} className="animate-spin" /> Carregando lista de animais...
              </div>
            ) : animaisFiltrados.length === 0 ? (
              <p className={styles.emptyMsg}>
                {buscaAnimal 
                  ? `Nenhum animal encontrado para "${buscaAnimal}".`
                  : filtroStatus === 'adotado'
                    ? 'Nenhum animal adotado até o momento.'
                    : filtroStatus === 'disponivel'
                      ? 'Nenhum animal disponível para adoção no momento.'
                      : 'Nenhum animal cadastrado no banco ainda.'}
              </p>
            ) : (
              <div className={styles.animaisList}>
                {animaisFiltrados.map((animal) => {
                  const urlFoto = animal.foto || animal.imagemUrl || animal.imagem || '';
                  const temFotoValida = urlFoto && urlFoto !== 'SEM_FOTO' && urlFoto !== 'undefined' && urlFoto !== 'null';

                  const pedidos = solicitacoesDoAnimal(animal);
                  const expandido = animalExpandido === animal.id;
                  const adotado = statusDoAnimal(animal) === 'adotado';
                  const processando = animalEmProcesso === animal.id;

                  return (
                    <div key={animal.id} className={styles.animalWrapper}>
                      <div className={`${styles.animalRow} ${adotado ? styles.animalRowAdotado : ''}`}>

                        {/* EXIBIÇÃO DE FOTO OU BOX "SEM FOTO" */}
                        {temFotoValida ? (
                          <Image 
                            src={urlFoto} 
                            alt={animal.nome} 
                            width={60} 
                            height={80} 
                            unoptimized 
                            className={styles.thumbImg} 
                          />
                        ) : (
                          <div className={styles.noPhotoBox}>
                            <ImageOff size={20} />
                            <span>Sem foto</span>
                          </div>
                        )}

                        <div className={styles.animalInfo}>
                          <h3>
                            {animal.id_animal ? <span className={styles.idAnimalTag}>{animal.id_animal}</span> : null}
                            {animal.nome}
                          </h3>
                          <p>
                            {animal.especie} • {animal.sexo === 'macho' ? 'Macho' : 'Fêmea'} • {String(animal.filhote) === 'true' ? 'Filhote' : 'Adulto'}
                          </p>

                          <div className={styles.statusLinha}>
                            <span className={`${styles.statusBadge} ${adotado ? styles.statusBadgeAdotado : styles.statusBadgeDisponivel}`}>
                              {adotado ? <HeartHandshake size={12} /> : <PawPrint size={12} />}
                              {ROTULO_STATUS[statusDoAnimal(animal)]}
                            </span>
                            {adotado && animal.data_adocao && (
                              <span className={styles.statusData}>
                                {formatarDataAdocao(animal.data_adocao)}
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => setAnimalExpandido(expandido ? null : animal.id)}
                            className={`${styles.btnSolicitacoes} ${pedidos.length > 0 ? styles.btnSolicitacoesAtivo : ''}`}
                          >
                            <ClipboardList size={14} />
                            {pedidos.length > 0
                              ? `${pedidos.length} solicitaç${pedidos.length === 1 ? 'ão' : 'ões'} de adoção`
                              : 'Nenhuma solicitação'}
                            {pedidos.length > 0 && (expandido ? <ChevronUp size={14} /> : <ChevronDown size={14} />)}
                          </button>
                        </div>

                        <div className={styles.actionGroup}>
                          <button 
                            onClick={() => handleIniciarEdicao(animal)} 
                            className={styles.btnEdit} 
                            title="Editar animal"
                          >
                            <Pencil size={16} />
                          </button>

                          <button
                            type="button"
                            onClick={() => alterarStatus(animal, adotado ? 'disponivel' : 'adotado')}
                            className={adotado ? styles.btnDisponibilizar : styles.btnAdotar}
                            title={adotado ? 'Disponibilizar novamente para adoção' : 'Marcar como adotado'}
                            disabled={processando}
                          >
                            {processando ? (
                              <Loader2 size={16} className="animate-spin" />
                            ) : adotado ? (
                              <RotateCcw size={16} />
                            ) : (
                              <HeartHandshake size={16} />
                            )}
                          </button>

                          <button 
                            onClick={() => handleExcluir(animal.id, animal.nome)} 
                            className={styles.btnDelete} 
                            title="Excluir animal"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>

                      {/* AÇÃO EM TEXTO: deixa explícito o que o botão faz */}
                      <div className={styles.acaoAdocaoLinha}>
                        <button
                          type="button"
                          onClick={() => alterarStatus(animal, adotado ? 'disponivel' : 'adotado')}
                          className={adotado ? styles.linkDisponibilizar : styles.linkAdotar}
                          disabled={processando}
                        >
                          {adotado ? (
                            <><RotateCcw size={13} /> Disponibilizar novamente</>
                          ) : (
                            <><HeartHandshake size={13} /> Marcar como adotado</>
                          )}
                        </button>
                      </div>

                      {/* PAINEL EXPANSÍVEL COM AS SOLICITAÇÕES DO ANIMAL */}
                      {expandido && pedidos.length > 0 && (
                        <div className={styles.solicitacoesPainel}>
                          {pedidos.map((s) => (
                            <div key={s.id} className={styles.solicitacaoCard}>
                              <div className={styles.solicitacaoTopo}>
                                <strong>{s.nome}</strong>
                                <span className={styles.solicitacaoData}>
                                  {s.created_at ? new Date(s.created_at).toLocaleString('pt-BR') : ''}
                                </span>
                              </div>
                              <div className={styles.solicitacaoInfo}>
                                <span><b>CPF:</b> {s.cpf || '-'}</span>
                                <span><b>Telefone:</b> {s.telefone || '-'}</span>
                                <span className={styles.solicitacaoEndereco}>
                                  <b>Endereço:</b> {[s.rua, s.numero && `nº ${s.numero}`, s.bairro, s.cidade, s.cep].filter(Boolean).join(', ') || '-'}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
