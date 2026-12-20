import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Baby, Check, CircleAlert, Heart, Mail, Upload, Users, Send, ChevronDown, ChevronUp, LockKeyhole, FileText } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { weddingConfig } from '@/lib/config';
import { supabase, type Rsvp } from '@/lib/supabase';

const ADMIN_USER = 'admin';
const ADMIN_PASSWORD = '2027belen';

type Invitee = {
  id: string;
  nombre: string;
  email?: string | null;
  telefono?: string | null;
  asistira?: boolean | null;
  cantidad_acompanantes?: number | null;
  mesa?: number | null;
  familia?: string | null;
  lista?: string | null;
  grupo?: string | null;
  invitacion_enviada?: boolean | null;
  pagado?: boolean | null;
  es_nino?: boolean | null;
  created_at?: string | null;
};

const toInvitee = (item: Rsvp): Invitee => ({
  id: item.id,
  nombre: item.nombre,
  email: item.email,
  telefono: item.telefono,
  asistira: item.asistira,
  cantidad_acompanantes: item.cantidad_acompanantes,
  mesa: item.mesa ?? null,
  familia: item.familia ?? null,
  lista: item.lista ?? null,
  grupo: item.grupo ?? null,
  invitacion_enviada: item.invitacion_enviada ?? false,
  pagado: item.pagado ?? false,
  es_nino: item.es_nino ?? false,
  created_at: item.created_at,
});

const getStoredUnreadConfirmations = (): Invitee[] => {
  if (typeof window === 'undefined') return [];

  try {
    const stored = window.localStorage.getItem(UNREAD_CONFIRMATIONS_STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed) ? parsed.filter((invitee): invitee is Invitee => Boolean(invitee?.id)) : [];
  } catch {
    return [];
  }
};

const TABLE_COUNT = 10;
const PAYMENT_AMOUNT_PER_PERSON = 50_000;
const UNREAD_CONFIRMATIONS_STORAGE_KEY = 'belen-facundo-unread-confirmations';
const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(amount);

const normalizePhone = (value: string | null | undefined) => {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  if (!digits) return '';

  if (digits.startsWith('54')) return `549${digits.slice(2)}`;
  if (digits.startsWith('0')) return `54${digits}`;
  return digits.startsWith('54') ? digits : `54${digits}`;
};

const INVITATION_URL = 'https://belu-facu.vercel.app/';
const FLYER_URL = `${INVITATION_URL}recordatorio-pago-boda.png`;

const buildInvitationLink = (nombre: string, familyName?: string | null, familyMembers: string[] = []) => {
  const params = new URLSearchParams();
  const cleanName = nombre.trim();
  const cleanFamily = familyName?.trim();
  const cleanMembers = Array.from(new Set(familyMembers.map((member) => member.trim()).filter(Boolean)));

  params.set('invitado', cleanName);
  if (cleanFamily) params.set('familia', cleanFamily);
  if (cleanMembers.length) params.set('integrantes', cleanMembers.join(', '));

  return `${INVITATION_URL}?${params.toString()}`;
};

const formatMessage = (nombre: string, customText: string, familyName?: string | null, familyMembers: string[] = []) => {
  const link = buildInvitationLink(nombre, familyName, familyMembers);
  const base = customText
    .replace(/\{nombre\}/gi, nombre)
    .replace(/\{nombres?\}/gi, nombre)
    .replace(/\{familia\}/gi, familyName ?? '')
    .replace(/\{grupos?\}/gi, familyName ?? '')
    .replace(/\{integrantes?\}/gi, familyMembers.join(', '))
    .replace(/\{miembros?\}/gi, familyMembers.join(', '))
    .replace(/\{bride\}/gi, weddingConfig.brideName)
    .replace(/\{groom\}/gi, weddingConfig.groomName)
    .replace(/\{link\}/gi, link)
    .trim();

  const familyText = familyName ? ` Familia: ${familyName}${familyMembers.length ? ` (${familyMembers.join(', ')})` : ''}.` : '';

  return (
    base ||
    `¡Hola ${nombre}!${familyText} Te invitamos a nuestra boda de ${weddingConfig.brideName} y ${weddingConfig.groomName}. Ingresá acá: ${link}`
  );
};

const formatPaymentReminder = (
  nombre: string,
  message: string,
  familyName: string | null,
  familyMembers: string[]
) =>
  message
    .replace(/\{nombre\}/gi, nombre)
    .replace(/\{fecha_limite\}/gi, weddingConfig.paymentDeadline)
    .replace(/\{alias\}/gi, weddingConfig.giftAlias)
    .replace(/\{monto\}/gi, weddingConfig.giftAmount)
    .replace(/\{link\}/gi, buildInvitationLink(nombre, familyName, familyMembers))
    .replace(/\{flyer\}/gi, FLYER_URL)
    .trim();

type FooterProps = {
  adminOnly?: boolean;
};

export default function Footer({ adminOnly = false }: FooterProps) {
  const [adminOpen, setAdminOpen] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [invitees, setInvitees] = useState<Invitee[]>([]);
  const [updatingStatusIds, setUpdatingStatusIds] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [familyName, setFamilyName] = useState('');
  const [selectedFamily, setSelectedFamily] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterFamily, setFilterFamily] = useState('all');
  const [filterMesa, setFilterMesa] = useState('all');
  const [showOnlyConfirmed, setShowOnlyConfirmed] = useState(false);
  const [draftInvitee, setDraftInvitee] = useState({
    nombre: '',
    email: '',
    telefono: '',
    mesa: null as number | null,
    familia: '',
    lista: '',
    grupo: '',
    asistira: false,
  });
  const [showNewInviteeForm, setShowNewInviteeForm] = useState(false);
  const [newInvitee, setNewInvitee] = useState({
    nombre: '',
    email: '',
    telefono: '',
    mesa: null as number | null,
    familia: '',
    lista: '',
    grupo: '',
    asistira: false,
  });
  const [customText, setCustomText] = useState(
    '¡Hola {nombre}! Te invitamos a celebrar nuestro día más especial. Te esperamos en nuestra boda de Belén y Facundo. Nos encantaría compartir este momento contigo. Invitación: {link}'
  );
  const [paymentReminderText, setPaymentReminderText] = useState(
    '¡Hola {nombre}! Te recordamos que la fecha límite para abonar la tarjeta es el {fecha_limite}. El monto es {monto} y el alias para transferir es {alias}. ¡Muchas gracias! Belén y Facundo.\n\nTu invitación personalizada: {link}\nFlyer: {flyer}'
  );
  const [paymentReminderStatus, setPaymentReminderStatus] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const [unreadConfirmations, setUnreadConfirmations] = useState<Invitee[]>(getStoredUnreadConfirmations);
  const [toastConfirmation, setToastConfirmation] = useState<Invitee | null>(
    () => getStoredUnreadConfirmations()[0] ?? null
  );
  const [showUnreadConfirmations, setShowUnreadConfirmations] = useState(false);
  const knownConfirmedIdsRef = useRef(new Set<string>());
  const [initialInviteesLoaded, setInitialInviteesLoaded] = useState(false);

  const addUnreadConfirmation = useCallback((invitee: Invitee) => {
    setUnreadConfirmations((current) => {
      if (current.some((item) => item.id === invitee.id)) return current;

      const next = [invitee, ...current];
      window.localStorage.setItem(UNREAD_CONFIRMATIONS_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
    setToastConfirmation(invitee);
  }, []);

  const markConfirmationsAsRead = () => {
    setUnreadConfirmations([]);
    setToastConfirmation(null);
    setShowUnreadConfirmations(false);
    window.localStorage.removeItem(UNREAD_CONFIRMATIONS_STORAGE_KEY);
  };

  const showNewConfirmations = () => {
    setShowUnreadConfirmations(true);
    setToastConfirmation(null);
    window.requestAnimationFrame(() => {
      document.getElementById('nuevas-confirmaciones')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  useEffect(() => {
    const fetchInvitees = async () => {
      setIsLoading(true);
      const { data, error } = await supabase.from('rsvp').select('*').order('created_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        const mappedInvitees = data.map(toInvitee);
        setInvitees(mappedInvitees);
        knownConfirmedIdsRef.current = new Set(
          mappedInvitees.filter((invitee) => invitee.asistira).map((invitee) => invitee.id)
        );
        setInitialInviteesLoaded(true);
      }
      setIsLoading(false);
    };

    const handleRsvpUpdated = () => {
      void fetchInvitees();
    };

    void fetchInvitees();
    window.addEventListener('rsvp-updated', handleRsvpUpdated);

    return () => {
      window.removeEventListener('rsvp-updated', handleRsvpUpdated);
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !initialInviteesLoaded) return;

    const refreshConfirmations = async () => {
      const { data, error } = await supabase.from('rsvp').select('*').order('created_at', { ascending: false });
      if (error || !Array.isArray(data)) return;

      const refreshedInvitees = data.map(toInvitee);
      const newConfirmations = refreshedInvitees.filter(
        (invitee) => invitee.asistira && !knownConfirmedIdsRef.current.has(invitee.id)
      );

      knownConfirmedIdsRef.current = new Set(
        refreshedInvitees.filter((invitee) => invitee.asistira).map((invitee) => invitee.id)
      );
      setInvitees(refreshedInvitees);
      newConfirmations.forEach(addUnreadConfirmation);
    };

    const channel = supabase
      .channel('rsvp-confirmations')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rsvp' },
        () => {
          void refreshConfirmations();
        }
      )
      .subscribe();
    const pollingId = window.setInterval(() => {
      void refreshConfirmations();
    }, 30_000);

    return () => {
      window.clearInterval(pollingId);
      void supabase.removeChannel(channel);
    };
  }, [addUnreadConfirmation, initialInviteesLoaded, isAuthenticated]);

  const selectedInvitees = useMemo(
    () => invitees.filter((invitee) => selectedIds.includes(invitee.id)),
    [invitees, selectedIds]
  );

  const tableGroups = useMemo(
    () =>
      Array.from({ length: TABLE_COUNT }, (_, index) => {
        const mesa = index + 1;
        return {
          mesa,
          invitees: invitees.filter((invitee) => invitee.mesa === mesa),
        };
      }),
    [invitees]
  );

  const familyGroups = useMemo(() => {
    const grouped = new Map<string, Invitee[]>();

    invitees.forEach((invitee) => {
      const labels = [invitee.familia, invitee.lista, invitee.grupo].filter(Boolean) as string[];
      labels.forEach((label) => {
        const key = label.trim();
        if (!key) return;
        const current = grouped.get(key) ?? [];
        if (!current.some((item) => item.id === invitee.id)) {
          current.push(invitee);
        }
        grouped.set(key, current);
      });
    });

    return Array.from(grouped.entries())
      .map(([name, groupInvitees]) => ({ name, invitees: groupInvitees }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [invitees]);

  const selectedFamilyMembers = useMemo(() => {
    if (!selectedFamily) return [];
    return invitees.filter((invitee) =>
      [invitee.familia, invitee.lista, invitee.grupo].includes(selectedFamily)
    );
  }, [invitees, selectedFamily]);

  const filteredInvitees = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    return invitees.filter((invitee) => {
      const matchesSearch =
        !query ||
        invitee.nombre.toLowerCase().includes(query) ||
        (invitee.telefono ?? '').toLowerCase().includes(query) ||
        (invitee.email ?? '').toLowerCase().includes(query) ||
        (invitee.familia ?? '').toLowerCase().includes(query) ||
        (invitee.grupo ?? '').toLowerCase().includes(query);

      const matchesFamily =
        filterFamily === 'all' ||
        [invitee.familia, invitee.lista, invitee.grupo].includes(filterFamily);

      const matchesMesa = filterMesa === 'all' || String(invitee.mesa ?? '') === filterMesa;
      const matchesConfirmed = !showOnlyConfirmed || invitee.asistira === true;

      return matchesSearch && matchesFamily && matchesMesa && matchesConfirmed;
    });
  }, [invitees, searchTerm, filterFamily, filterMesa, showOnlyConfirmed]);

  const adminSummary = useMemo(() => {
    const confirmed = invitees.filter((invitee) => invitee.asistira).length;
    const pending = invitees.length - confirmed;
    const uniqueFamilies = new Set(
      invitees
        .flatMap((invitee) => [invitee.familia, invitee.lista, invitee.grupo])
        .filter((value): value is string => Boolean(value))
    );
    const uniqueTables = new Set(
      invitees
        .map((invitee) => invitee.mesa)
        .filter((value): value is number => typeof value === 'number' && value > 0)
    );

    return {
      total: invitees.length,
      confirmed,
      pending,
      families: uniqueFamilies.size,
      tables: uniqueTables.size,
    };
  }, [invitees]);

  const paymentSummary = useMemo(() => {
    const billableInvitees = invitees.filter((invitee) => invitee.es_nino !== true);
    const paidCount = billableInvitees.filter((invitee) => invitee.pagado === true).length;
    const pendingCount = billableInvitees.length - paidCount;
    const childrenCount = invitees.length - billableInvitees.length;

    return {
      paidCount,
      pendingCount,
      billableCount: billableInvitees.length,
      childrenCount,
      collected: paidCount * PAYMENT_AMOUNT_PER_PERSON,
      pending: pendingCount * PAYMENT_AMOUNT_PER_PERSON,
      expected: billableInvitees.length * PAYMENT_AMOUNT_PER_PERSON,
    };
  }, [invitees]);

  const startEditing = (invitee: Invitee) => {
    setEditingId(invitee.id);
    setDraftInvitee({
      nombre: invitee.nombre ?? '',
      email: invitee.email ?? '',
      telefono: invitee.telefono ?? '',
      mesa: invitee.mesa ?? null,
      familia: invitee.familia ?? '',
      lista: invitee.lista ?? '',
      grupo: invitee.grupo ?? '',
      asistira: invitee.asistira ?? false,
    });
  };

  const saveInvitee = async () => {
    if (!editingId) return;

    const trimmedNombre = draftInvitee.nombre.trim();
    const trimmedEmail = draftInvitee.email.trim();
    const trimmedTelefono = draftInvitee.telefono.trim();

    if (!trimmedNombre) return;

    const familyValue = draftInvitee.familia?.trim() || null;
    const listValue = draftInvitee.lista?.trim() || null;
    const groupValue = draftInvitee.grupo?.trim() || null;

    const safeEmail = trimmedEmail || '';

    const { error } = await supabase
      .from('rsvp')
      .update({
        nombre: trimmedNombre,
        email: safeEmail,
        telefono: trimmedTelefono || null,
        mesa: draftInvitee.mesa,
        familia: familyValue,
        lista: listValue,
        grupo: groupValue,
        asistira: draftInvitee.asistira,
      })
      .eq('id', editingId);

    if (!error) {
      setInvitees((current) =>
        current.map((item) =>
          item.id === editingId
            ? {
                ...item,
                nombre: trimmedNombre,
                email: trimmedEmail || '',
                telefono: trimmedTelefono || null,
                mesa: draftInvitee.mesa,
                familia: familyValue,
                lista: listValue,
                grupo: groupValue,
                asistira: draftInvitee.asistira,
              }
            : item
        )
      );
      setEditingId(null);
    }
  };

  const createInvitee = async () => {
    const trimmedNombre = newInvitee.nombre.trim();
    if (!trimmedNombre) return;

    const payload = {
      id:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      nombre: trimmedNombre,
      email: newInvitee.email.trim() || '',
      telefono: newInvitee.telefono.trim() || null,
      mesa: newInvitee.mesa ?? null,
      familia: newInvitee.familia.trim() || null,
      lista: newInvitee.lista.trim() || null,
      grupo: newInvitee.grupo.trim() || null,
      asistira: newInvitee.asistira,
      cantidad_acompanantes: 0,
      invitacion_enviada: false,
      pagado: false,
      es_nino: false,
      mensaje: null,
      restriccion_alimentaria: null,
      cancion_recomendada: null,
      created_at: new Date().toISOString(),
    };

    const { data, error } = await supabase.from('rsvp').insert(payload).select().single();

    if (error) {
      console.error(error);
      window.alert('No se pudo crear el invitado. Revisá la conexión o las políticas de Supabase.');
      return;
    }

    const createdInvitee: Invitee = {
      id: data.id,
      nombre: data.nombre,
      email: data.email,
      telefono: data.telefono,
      asistira: data.asistira,
      cantidad_acompanantes: data.cantidad_acompanantes ?? 0,
      mesa: data.mesa ?? null,
      familia: data.familia ?? null,
      lista: data.lista ?? null,
      grupo: data.grupo ?? null,
      invitacion_enviada: data.invitacion_enviada ?? false,
      pagado: data.pagado ?? false,
      es_nino: data.es_nino ?? false,
      created_at: data.created_at,
    };

    setInvitees((current) => [createdInvitee, ...current]);
    setNewInvitee({
      nombre: '',
      email: '',
      telefono: '',
      mesa: null,
      familia: '',
      lista: '',
      grupo: '',
      asistira: false,
    });
    setShowNewInviteeForm(false);
  };

  const deleteInvitee = async (id: string) => {
    const confirmed = window.confirm('¿Seguro que querés borrar este invitado?');
    if (!confirmed) return;

    const { error } = await supabase.from('rsvp').delete().eq('id', id);
    if (error) {
      console.error(error);
      window.alert('No se pudo borrar el invitado. Revisá la política DELETE en Supabase.');
      return;
    }

    setInvitees((current) => current.filter((invitee) => invitee.id !== id));
    setSelectedIds((current) => current.filter((item) => item !== id));
    if (editingId === id) {
      setEditingId(null);
    }
  };

  const toggleInvitee = (id: string) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  };

  const toggleInvitationSent = async (invitee: Invitee) => {
    const nextValue = !(invitee.invitacion_enviada ?? false);

    const { error } = await supabase
      .from('rsvp')
      .update({ invitacion_enviada: nextValue })
      .eq('id', invitee.id);

    if (!error) {
      setInvitees((current) =>
        current.map((item) =>
          item.id === invitee.id ? { ...item, invitacion_enviada: nextValue } : item
        )
      );
    }
  };

  const togglePaymentStatus = async (invitee: Invitee) => {
    if (updatingStatusIds.has(invitee.id) || invitee.es_nino) return;

    const nextValue = !(invitee.pagado ?? false);
    setUpdatingStatusIds((current) => new Set(current).add(invitee.id));

    try {
      const { error } = await supabase
        .from('rsvp')
        .update({ pagado: nextValue })
        .eq('id', invitee.id);

      if (error) {
        console.error(error);
        window.alert('No se pudo actualizar el estado de pago. Revisá la conexión o las políticas de Supabase.');
        return;
      }

      setInvitees((current) =>
        current.map((item) => (item.id === invitee.id ? { ...item, pagado: nextValue } : item))
      );
    } catch (error) {
      console.error(error);
      window.alert('No se pudo actualizar el estado de pago. Revisá la conexión o las políticas de Supabase.');
    } finally {
      setUpdatingStatusIds((current) => {
        const next = new Set(current);
        next.delete(invitee.id);
        return next;
      });
    }
  };

  const toggleChildStatus = async (invitee: Invitee) => {
    if (updatingStatusIds.has(invitee.id)) return;

    const nextIsChild = !(invitee.es_nino ?? false);
    const nextPaymentStatus = nextIsChild ? false : (invitee.pagado ?? false);
    setUpdatingStatusIds((current) => new Set(current).add(invitee.id));

    try {
      const { error } = await supabase
        .from('rsvp')
        .update({ es_nino: nextIsChild, pagado: nextPaymentStatus })
        .eq('id', invitee.id);

      if (error) {
        console.error(error);
        window.alert('No se pudo actualizar la categoría del invitado. Revisá la conexión o las políticas de Supabase.');
        return;
      }

      setInvitees((current) =>
        current.map((item) =>
          item.id === invitee.id
            ? { ...item, es_nino: nextIsChild, pagado: nextPaymentStatus }
            : item
        )
      );
    } catch (error) {
      console.error(error);
      window.alert('No se pudo actualizar la categoría del invitado. Revisá la conexión o las políticas de Supabase.');
    } finally {
      setUpdatingStatusIds((current) => {
        const next = new Set(current);
        next.delete(invitee.id);
        return next;
      });
    }
  };

  const handleFileImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, string | number | boolean>>(sheet, {
        defval: '',
      });

      const imported = rows
        .map((row) => {
          const nombre = String(row.nombre ?? row.Nombre ?? row.name ?? '').trim();
          const telefono =
            String(row.telefono ?? row.Telefono ?? row.whatsapp ?? row['WhatsApp'] ?? '').trim();
          const email = String(row.email ?? row.Email ?? '').trim();
          const rawMesa = row.mesa ?? row.Mesa ?? row['Mesa'] ?? row['Mesa Nº'] ?? row['mesa_numero'] ?? null;
          const mesaNumber = Number(rawMesa);
          const mesa = Number.isFinite(mesaNumber) && mesaNumber >= 1 && mesaNumber <= TABLE_COUNT ? mesaNumber : null;
          const familia = String(row.familia ?? row.Familia ?? row['Familia'] ?? row['Grupo familiar'] ?? '').trim();
          const lista = String(row.lista ?? row.Lista ?? row['Lista'] ?? row['Lista familiar'] ?? '').trim();
          const grupo = String(row.grupo ?? row.Grupo ?? row['Grupo'] ?? '').trim();
          const rawAsistira = row.asistira ?? row.Asistira ?? row['Asistirá'] ?? row['Asistencia'] ?? false;

          if (!nombre) return null;

          const generatedId =
            typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

          return {
            id: generatedId,
            nombre,
            email: email || null,
            telefono: telefono || null,
            asistira: rawAsistira === true || rawAsistira === 'true' || rawAsistira === 'si' || rawAsistira === 'sí',
            cantidad_acompanantes: Number(row.acompanantes ?? row['Cantidad acompañantes'] ?? 0) || 0,
            mesa,
            familia: familia || null,
            lista: lista || null,
            grupo: grupo || null,
            invitacion_enviada: false,
            pagado: false,
            es_nino: false,
            created_at: new Date().toISOString(),
          } satisfies Invitee;
        })
        .filter(Boolean) as Invitee[];

      if (!imported.length) {
        setImportMessage('No se encontraron filas válidas en el archivo.');
        return;
      }

      const rowsToInsert = imported.map((invitee) => ({
        id: invitee.id,
        nombre: invitee.nombre,
        email: invitee.email || '',
        telefono: invitee.telefono || null,
        asistira: invitee.asistira ?? false,
        cantidad_acompanantes: invitee.cantidad_acompanantes ?? 0,
        mesa: invitee.mesa ?? null,
        familia: invitee.familia ?? null,
        lista: invitee.lista ?? null,
        grupo: invitee.grupo ?? null,
        invitacion_enviada: invitee.invitacion_enviada ?? false,
        pagado: false,
        es_nino: false,
        mensaje: null,
        restriccion_alimentaria: null,
        cancion_recomendada: null,
        created_at: invitee.created_at ?? new Date().toISOString(),
      }));

      const { error } = await supabase.from('rsvp').insert(rowsToInsert);

      if (error) {
        throw error;
      }

      setInvitees((current) => [...imported, ...current]);
      setImportMessage(`Se importaron ${imported.length} invitado${imported.length > 1 ? 's' : ''}.`);
      event.target.value = '';
    } catch (error) {
      setImportMessage('No se pudo leer el archivo. Verificá que sea un Excel o CSV válido.');
      console.error(error);
    }
  };

  const sendInvites = async () => {
    if (!selectedInvitees.length) return;

    const selectedIdsToMark = selectedInvitees.map((invitee) => invitee.id);

    selectedInvitees.forEach((invitee) => {
      const phone = normalizePhone(invitee.telefono ?? null);
      if (!phone) return;
      const familyName = invitee.familia ?? invitee.lista ?? invitee.grupo ?? null;
      const familyMembers = invitees
        .filter((item) =>
          [item.familia, item.lista, item.grupo].includes(familyName ?? '') && item.nombre !== invitee.nombre
        )
        .map((item) => item.nombre);
      const message = encodeURIComponent(formatMessage(invitee.nombre, customText, familyName, [invitee.nombre, ...familyMembers]));
      const url = `https://wa.me/${phone}?text=${message}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    });

    const { error } = await supabase
      .from('rsvp')
      .update({ invitacion_enviada: true })
      .in('id', selectedIdsToMark);

    if (!error) {
      setInvitees((current) =>
        current.map((invitee) =>
          selectedIdsToMark.includes(invitee.id)
            ? { ...invitee, invitacion_enviada: true }
            : invitee
        )
      );
    }
  };

  const sendPaymentReminders = () => {
    setPaymentReminderStatus('');
    if (!selectedInvitees.length) {
      setPaymentReminderStatus('Seleccioná al menos un invitado para preparar el recordatorio.');
      return;
    }

    if (!paymentReminderText.trim()) {
      setPaymentReminderStatus('Escribí el texto del recordatorio antes de continuar.');
      return;
    }

    const inviteesWithPhone = selectedInvitees.filter((invitee) =>
      normalizePhone(invitee.telefono ?? null)
    );
    if (!inviteesWithPhone.length) {
      setPaymentReminderStatus('Los invitados seleccionados no tienen un teléfono válido cargado.');
      return;
    }

    inviteesWithPhone.forEach((invitee) => {
      const phone = normalizePhone(invitee.telefono ?? null);
      const familyName = invitee.familia ?? invitee.lista ?? invitee.grupo ?? null;
      const familyMembers = familyName
        ? invitees
            .filter((item) =>
              [item.familia, item.lista, item.grupo].includes(familyName)
            )
            .map((item) => item.nombre)
        : [invitee.nombre];
      const message = encodeURIComponent(
        formatPaymentReminder(invitee.nombre, paymentReminderText, familyName, familyMembers)
      );
      window.open(`https://wa.me/${phone}?text=${message}`, '_blank', 'noopener,noreferrer');
    });

    const missingPhoneCount = selectedInvitees.length - inviteesWithPhone.length;
    setPaymentReminderStatus(
      `Se prepararon ${inviteesWithPhone.length} recordatorio${inviteesWithPhone.length === 1 ? '' : 's'} en WhatsApp. Revisá y enviá cada mensaje.${missingPhoneCount ? ` ${missingPhoneCount} invitado${missingPhoneCount === 1 ? '' : 's'} sin teléfono fueron omitidos.` : ''}`
    );
  };

  const exportInvitees = () => {
    const rows = (filteredInvitees.length ? filteredInvitees : invitees).map((invitee) => ({
      nombre: invitee.nombre,
      telefono: invitee.telefono ?? '',
      email: invitee.email ?? '',
      mesa: invitee.mesa ?? '',
      familia: invitee.familia ?? '',
      lista: invitee.lista ?? '',
      grupo: invitee.grupo ?? '',
      asistira: invitee.asistira ? 'Sí' : 'No',
      acompanantes: invitee.cantidad_acompanantes ?? 0,
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Invitados');
    XLSX.writeFile(wb, `invitados_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const exportInviteesPdf = () => {
    const exportRows = (filteredInvitees.length ? filteredInvitees : invitees).slice().sort((a, b) => {
      const familyCompare = (a.familia ?? a.lista ?? a.grupo ?? '').localeCompare(
        b.familia ?? b.lista ?? b.grupo ?? '',
        'es',
        { sensitivity: 'base' }
      );
      if (familyCompare !== 0) return familyCompare;
      return (a.mesa ?? Number.MAX_SAFE_INTEGER) - (b.mesa ?? Number.MAX_SAFE_INTEGER) || a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
    });

    const doc = new jsPDF({ orientation: 'landscape' });
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFontSize(18);
    doc.setTextColor(42, 36, 24);
    doc.text('Lista de invitados', 14, 18);

    doc.setFontSize(10);
    doc.setTextColor(124, 94, 60);
    doc.text(`${exportRows.length} registro${exportRows.length === 1 ? '' : 's'}`, pageWidth - 14, 18, { align: 'right' });

    const tableData = exportRows.map((invitee) => [
      invitee.nombre ?? '',
      invitee.familia ?? invitee.lista ?? invitee.grupo ?? '',
      invitee.mesa ? String(invitee.mesa) : '—',
      invitee.telefono ?? '',
      invitee.email ?? '',
      invitee.asistira ? 'Confirmado' : 'Pendiente',
    ]);

    autoTable(doc, {
      head: [['Nombre', 'Familia', 'Mesa', 'Teléfono', 'Email', 'Estado']],
      body: tableData,
      startY: 28,
      styles: {
        fontSize: 9,
        cellPadding: 4,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [240, 234, 222],
        textColor: [42, 36, 24],
        fontStyle: 'bold',
      },
      alternateRowStyles: {
        fillColor: [255, 250, 244],
      },
      margin: { left: 10, right: 10 },
      didDrawPage: (data) => {
        doc.setFontSize(8);
        doc.setTextColor(124, 94, 60);
        doc.text('Belén y Facundo', data.settings.margin.left, doc.internal.pageSize.getHeight() - 8);
      },
    });

    doc.save(`invitados_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  const assignFamilyToSelection = async (newFamilyName: string) => {
    const trimmedName = newFamilyName.trim();
    if (!trimmedName) return;

    const targetIds = selectedIds.length ? selectedIds : invitees.map((invitee) => invitee.id);
    if (!targetIds.length) return;

    const { error } = await supabase
      .from('rsvp')
      .update({ familia: trimmedName, lista: trimmedName, grupo: trimmedName })
      .in('id', targetIds);

    if (!error) {
      setInvitees((current) =>
        current.map((invitee) =>
          targetIds.includes(invitee.id)
            ? {
                ...invitee,
                familia: trimmedName,
                lista: trimmedName,
                grupo: trimmedName,
              }
            : invitee
        )
      );
      setFamilyName('');
      setSelectedFamily(trimmedName);
    }
  };

  const renameFamilyGroup = async (oldName: string, newName: string) => {
    const trimmedName = newName.trim();
    if (!trimmedName || trimmedName === oldName) return;

    const targetIds = invitees
      .filter((invitee) => [invitee.familia, invitee.lista, invitee.grupo].includes(oldName))
      .map((invitee) => invitee.id);

    if (!targetIds.length) return;

    const { error } = await supabase
      .from('rsvp')
      .update({ familia: trimmedName, lista: trimmedName, grupo: trimmedName })
      .in('id', targetIds);

    if (!error) {
      setInvitees((current) =>
        current.map((invitee) =>
          targetIds.includes(invitee.id)
            ? {
                ...invitee,
                familia: trimmedName,
                lista: trimmedName,
                grupo: trimmedName,
              }
            : invitee
        )
      );
      setSelectedFamily(trimmedName);
    }
  };

  const deleteFamilyGroup = async (groupName: string) => {
    const targetIds = invitees
      .filter((invitee) => [invitee.familia, invitee.lista, invitee.grupo].includes(groupName))
      .map((invitee) => invitee.id);

    if (!targetIds.length) return;

    const { error } = await supabase
      .from('rsvp')
      .update({ familia: null, lista: null, grupo: null })
      .in('id', targetIds);

    if (!error) {
      setInvitees((current) =>
        current.map((invitee) =>
          targetIds.includes(invitee.id)
            ? {
                ...invitee,
                familia: null,
                lista: null,
                grupo: null,
              }
            : invitee
        )
      );
      if (selectedFamily === groupName) {
        setSelectedFamily(null);
      }
    }
  };

  const sendFamilyGroup = async (groupName: string) => {
    const groupInvitees = invitees.filter(
      (invitee) =>
        [invitee.familia, invitee.lista, invitee.grupo].filter(Boolean).includes(groupName)
    );

    const familyMembers = Array.from(new Set(groupInvitees.map((invitee) => invitee.nombre))).filter(Boolean);

    groupInvitees.forEach((invitee) => {
      const phone = normalizePhone(invitee.telefono ?? null);
      if (!phone) return;
      const message = encodeURIComponent(formatMessage(invitee.nombre, customText, groupName, familyMembers));
      const url = `https://wa.me/${phone}?text=${message}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    });

    if (!groupInvitees.length) return;

    const targetIds = groupInvitees.map((invitee) => invitee.id);
    const { error } = await supabase
      .from('rsvp')
      .update({ invitacion_enviada: true })
      .in('id', targetIds);

    if (!error) {
      setInvitees((current) =>
        current.map((invitee) =>
          targetIds.includes(invitee.id) ? { ...invitee, invitacion_enviada: true } : invitee
        )
      );
    }
  };

  const handleLogin = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (username === ADMIN_USER && password === ADMIN_PASSWORD) {
      setIsAuthenticated(true);
      setLoginError('');
      setAdminOpen(true);
      return;
    }

    setLoginError('Usuario o contraseña incorrectos.');
  };

  const adminVehicle = (
    <div className="w-full text-left">
      {toastConfirmation && (
        <aside
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 w-[min(24rem,calc(100vw-2.5rem))] rounded-2xl border border-[#b8d0a5] bg-[#f4f9ee] p-4 shadow-[0_16px_35px_rgba(58,48,34,0.2)]"
        >
          <div className="flex gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#dcebd0]">
              <Check className="h-5 w-5 text-[#52733a]" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#3a3022]">
                {toastConfirmation.nombre} confirmó su asistencia
              </p>
              <p className="mt-1 text-xs text-[#627052]">
                Se agregó a las nuevas confirmaciones.
              </p>
              <button
                type="button"
                onClick={showNewConfirmations}
                className="mt-3 text-xs font-semibold uppercase tracking-[0.16em] text-[#52733a] underline-offset-4 hover:underline"
              >
                Ver confirmaciones
              </button>
            </div>
          </div>
        </aside>
      )}

      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[#3a3022]">
          <Users className="h-5 w-5 text-[#b08968]" />
          <h3 className="text-lg font-semibold">Panel de invitados</h3>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowNewInviteeForm((value) => !value)}
            className="rounded-full bg-[#2a2418] px-3 py-2 text-[10px] uppercase tracking-[0.2em] text-[#f9f4ee]"
          >
            {showNewInviteeForm ? 'Cerrar' : 'Nuevo invitado'}
          </button>
          <button
            type="button"
            onClick={exportInviteesPdf}
            className="inline-flex items-center gap-2 rounded-full border border-[#d4b483]/35 bg-white px-2.5 py-2 text-[10px] uppercase tracking-[0.2em] text-[#3a3022]"
          >
            <FileText className="h-4 w-4" />
            Export PDF
          </button>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[#d4b483]/35 bg-white px-2.5 py-2 text-xs font-medium text-[#3a3022]">
            <Upload className="h-4 w-4" />
            Import Excel
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleFileImport} />
          </label>
          {adminOnly && (
            <button
              type="button"
              onClick={() => {
                window.location.hash = '';
              }}
              className="rounded-full border border-[#d4b483]/35 bg-white px-3 py-2 text-[10px] uppercase tracking-[0.2em] text-[#3a3022]"
            >
              Volver
            </button>
          )}
        </div>
      </div>

      {unreadConfirmations.length > 0 && (
        <section
          id="nuevas-confirmaciones"
          className="mb-5 rounded-2xl border border-[#b8d0a5] bg-[#f4f9ee] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setShowUnreadConfirmations((current) => !current)}
              className="flex items-center gap-2 text-left text-sm font-semibold text-[#3a3022]"
              aria-expanded={showUnreadConfirmations}
            >
              <Check className="h-4 w-4 text-[#6b8e4e]" />
              Nuevas confirmaciones ({unreadConfirmations.length})
              {showUnreadConfirmations ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={markConfirmationsAsRead}
              className="rounded-full border border-[#9fbd85] bg-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#52733a]"
            >
              Marcar como vistas
            </button>
          </div>

          {showUnreadConfirmations && (
            <ul className="mt-3 space-y-2">
              {unreadConfirmations.map((invitee) => (
                <li key={invitee.id} className="rounded-xl border border-[#d7e5c9] bg-white px-3 py-2 text-sm text-[#3a3022]">
                  <span className="font-medium">{invitee.nombre}</span>
                  <span className="ml-2 text-xs text-[#6b8e4e]">confirmó que asistirá</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {showNewInviteeForm && (
        <div className="mb-5 rounded-2xl border border-[#e6d5b8] bg-white p-3">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h4 className="text-sm font-semibold uppercase tracking-[0.2em] text-[#3a3022]">Agregar invitado</h4>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
              Nombre
              <input
                type="text"
                value={newInvitee.nombre}
                onChange={(e) => setNewInvitee((current) => ({ ...current, nombre: e.target.value }))}
                className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
              />
            </label>
            <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
              Email
              <input
                type="email"
                value={newInvitee.email}
                onChange={(e) => setNewInvitee((current) => ({ ...current, email: e.target.value }))}
                className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
              />
            </label>
            <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
              Teléfono
              <input
                type="text"
                value={newInvitee.telefono}
                onChange={(e) => setNewInvitee((current) => ({ ...current, telefono: e.target.value }))}
                className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
              />
            </label>
            <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
              Mesa
              <select
                value={newInvitee.mesa ?? ''}
                onChange={(e) =>
                  setNewInvitee((current) => ({
                    ...current,
                    mesa: e.target.value === '' ? null : Number(e.target.value),
                  }))
                }
                className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
              >
                <option value="">Sin mesa</option>
                {Array.from({ length: TABLE_COUNT }, (_, index) => (
                  <option key={index + 1} value={index + 1}>
                    Mesa {index + 1}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c] sm:col-span-2">
              Familia / lista
              <input
                type="text"
                value={newInvitee.familia || newInvitee.lista || ''}
                onChange={(e) =>
                  setNewInvitee((current) => ({
                    ...current,
                    familia: e.target.value,
                    lista: e.target.value,
                    grupo: e.target.value,
                  }))
                }
                className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
              />
            </label>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
              <input
                type="checkbox"
                checked={newInvitee.asistira}
                onChange={(e) => setNewInvitee((current) => ({ ...current, asistira: e.target.checked }))}
                className="h-4 w-4 accent-[#b08968]"
              />
              Confirma asistencia
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={createInvitee}
                className="rounded-full bg-[#2a2418] px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] text-[#f9f4ee]"
              >
                Guardar
              </button>
              <button
                type="button"
                onClick={() => setShowNewInviteeForm(false)}
                className="rounded-full border border-[#d4b483]/30 bg-white px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] text-[#4d3d2a]"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="mb-4 rounded-2xl border border-[#e6d5b8] bg-white p-3">
        <label className="mb-2 block text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
          Mensaje personalizado
        </label>
        <textarea
          value={customText}
          onChange={(e) => setCustomText(e.target.value)}
          rows={4}
          className="w-full resize-none rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
        />
      </div>

      <div className="mb-4 rounded-2xl border border-[#e6d5b8] bg-white p-3">
        <label className="mb-2 block text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
          Recordatorio de pago
        </label>
        <textarea
          value={paymentReminderText}
          onChange={(e) => setPaymentReminderText(e.target.value)}
          rows={4}
          className="w-full resize-none rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
        />
        <p className="mt-2 text-xs text-[#7c5e3c]">
          Variables disponibles: {'{nombre}'}, {'{fecha_limite}'}, {'{monto}'}, {'{alias}'}, {'{link}'} y {'{flyer}'}.
        </p>
        {paymentReminderStatus && (
          <p role="status" className="mt-2 text-sm text-[#7c5e3c]">
            {paymentReminderStatus}
          </p>
        )}
      </div>

      <section className="mb-5 rounded-2xl border border-[#d7c6a7] bg-[#fffaf2] p-4">
        <div className="mb-3">
          <h4 className="text-sm font-semibold uppercase tracking-[0.18em] text-[#3a3022]">Resumen de pagos</h4>
          <p className="mt-1 text-xs text-[#7c5e3c]">
            Cálculo a razón de {formatCurrency(PAYMENT_AMOUNT_PER_PERSON)} por invitado; cada registro cuenta como una persona.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-3 text-center">
            <p className="text-[10px] uppercase tracking-[0.2em] text-emerald-800">Personas que pagaron</p>
            <p className="mt-2 text-2xl font-semibold text-emerald-900">{paymentSummary.paidCount}</p>
            <p className="mt-1 text-xs text-emerald-800">invitados</p>
          </div>
          <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-3 text-center">
            <p className="text-[10px] uppercase tracking-[0.2em] text-emerald-800">Recaudado</p>
            <p className="mt-2 text-2xl font-semibold text-emerald-900">{formatCurrency(paymentSummary.collected)}</p>
            <p className="mt-1 text-xs text-emerald-800">{paymentSummary.paidCount} pagados</p>
          </div>
          <div className="rounded-2xl border border-red-300 bg-red-50 p-3 text-center">
            <p className="text-[10px] uppercase tracking-[0.2em] text-red-800">Pendiente de cobro</p>
            <p className="mt-2 text-2xl font-semibold text-red-900">{formatCurrency(paymentSummary.pending)}</p>
            <p className="mt-1 text-xs text-red-800">{paymentSummary.pendingCount} sin pagar</p>
          </div>
          <div className="rounded-2xl border border-[#d7c6a7] bg-white p-3 text-center">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#7c5e3c]">Total estimado</p>
            <p className="mt-2 text-2xl font-semibold text-[#2a2418]">{formatCurrency(paymentSummary.expected)}</p>
            <p className="mt-1 text-xs text-[#7c5e3c]">
              {paymentSummary.billableCount} personas con cargo
            </p>
            <p className="text-xs text-[#7c5e3c]">
              {paymentSummary.childrenCount} niños/as excluidos
            </p>
          </div>
        </div>
      </section>

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-[#d7c6a7] bg-[#fffaf2] p-3 text-center">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#7c5e3c]">Total</p>
          <p className="mt-2 text-2xl font-semibold text-[#2a2418]">{adminSummary.total}</p>
        </div>
        <div className="rounded-2xl border border-[#d7c6a7] bg-[#fffaf2] p-3 text-center">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#7c5e3c]">Confirman</p>
          <p className="mt-2 text-2xl font-semibold text-[#2a2418]">{adminSummary.confirmed}</p>
        </div>
        <div className="rounded-2xl border border-[#d7c6a7] bg-[#fffaf2] p-3 text-center">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#7c5e3c]">Pendientes</p>
          <p className="mt-2 text-2xl font-semibold text-[#2a2418]">{adminSummary.pending}</p>
        </div>
        <div className="rounded-2xl border border-[#d7c6a7] bg-[#fffaf2] p-3 text-center">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#7c5e3c]">Familias</p>
          <p className="mt-2 text-2xl font-semibold text-[#2a2418]">{adminSummary.families}</p>
        </div>
        <div className="rounded-2xl border border-[#d7c6a7] bg-[#fffaf2] p-3 text-center">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#7c5e3c]">Mesas</p>
          <p className="mt-2 text-2xl font-semibold text-[#2a2418]">{adminSummary.tables}</p>
        </div>
      </div>

      <div className="mb-5 rounded-2xl border border-[#e6d5b8] bg-white p-3">
        <div className="grid gap-3 md:grid-cols-[1.4fr_1fr_1fr_auto_auto] md:items-end">
          <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
            Buscar invitado
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Nombre, teléfono o familia"
              className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
            />
          </label>

          <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
            Familia
            <select
              value={filterFamily}
              onChange={(e) => setFilterFamily(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
            >
              <option value="all">Todas</option>
              {familyGroups.map(({ name }) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>

          <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
            Mesa
            <select
              value={filterMesa}
              onChange={(e) => setFilterMesa(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
            >
              <option value="all">Todas</option>
              {Array.from({ length: TABLE_COUNT }, (_, index) => (
                <option key={index + 1} value={String(index + 1)}>
                  Mesa {index + 1}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
            <input
              type="checkbox"
              checked={showOnlyConfirmed}
              onChange={(e) => setShowOnlyConfirmed(e.target.checked)}
              className="h-4 w-4 accent-[#b08968]"
            />
            Confirman
          </label>

          <button
            type="button"
            onClick={exportInvitees}
            className="rounded-full bg-[#2a2418] px-4 py-2 text-[10px] uppercase tracking-[0.2em] text-[#f9f4ee]"
          >
            Export Excel
          </button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-[#7c5e3c]">
          {selectedInvitees.length} seleccionados
        </span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={sendPaymentReminders}
            className="inline-flex items-center gap-2 rounded-full bg-emerald-800 px-4 py-2 text-xs font-medium uppercase tracking-[0.2em] text-white transition hover:bg-emerald-900"
          >
            <Send className="h-4 w-4" />
            Recordar pago
          </button>
          <button
            type="button"
            onClick={sendInvites}
            className="inline-flex items-center gap-2 rounded-full bg-[#2a2418] px-4 py-2 text-xs font-medium uppercase tracking-[0.25em] text-[#f9f4ee] transition hover:bg-[#3b3128]"
          >
            <Send className="h-4 w-4" />
            Enviar WhatsApp
          </button>
        </div>
      </div>

      <div className="mb-5 rounded-2xl border border-[#e6d5b8] bg-white p-3">
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex-1 text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
            Crear lista / familia
            <input
              type="text"
              value={familyName}
              onChange={(e) => setFamilyName(e.target.value)}
              placeholder="Ej: Familia Pérez"
              className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-[#fffdf9] px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
            />
          </label>
          <button
            type="button"
            onClick={() => assignFamilyToSelection(familyName)}
            className="rounded-full bg-[#2a2418] px-4 py-2 text-[10px] uppercase tracking-[0.2em] text-[#f9f4ee]"
          >
            Guardar grupo
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {familyGroups.map(({ name, invitees: groupInvitees }) => {
            const isActive = selectedFamily === name;
            return (
              <div key={name} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedFamily(isActive ? null : name)}
                  className={`rounded-full border px-2.5 py-1.5 text-[10px] uppercase tracking-[0.2em] ${
                    isActive
                      ? 'border-[#b08968] bg-[#f6ebde] text-[#3a3022]'
                      : 'border-[#d4b483]/30 bg-[#f8f0e2] text-[#4d3d2a]'
                  }`}
                >
                  {name} ({groupInvitees.length})
                </button>
                <button
                  type="button"
                  onClick={() => sendFamilyGroup(name)}
                  className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-[9px] uppercase tracking-[0.16em] text-emerald-700"
                  title="Enviar WhatsApp a esta familia"
                >
                  WA
                </button>
              </div>
            );
          })}
        </div>

        {selectedFamily && (
          <div className="mt-4 rounded-2xl border border-[#eadcc1] bg-[#fffaf2] p-3">
            <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h4 className="text-sm font-semibold uppercase tracking-[0.2em] text-[#3a3022]">
                Miembros de {selectedFamily}
              </h4>
              <div className="flex gap-2">
                <input
                  type="text"
                  defaultValue={selectedFamily}
                  onBlur={(e) => renameFamilyGroup(selectedFamily, e.target.value)}
                  className="w-36 rounded-lg border border-[#e0d0b0] bg-white px-2 py-1 text-xs text-[#3a3022] outline-none"
                />
                <button
                  type="button"
                  onClick={() => deleteFamilyGroup(selectedFamily)}
                  className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[9px] uppercase tracking-[0.16em] text-red-700"
                >
                  Borrar
                </button>
              </div>
            </div>

            <ul className="space-y-1 text-sm text-[#5d4b3a]">
              {selectedFamilyMembers.length === 0 ? (
                <li className="text-[#7c5e3c]">No hay miembros cargados.</li>
              ) : (
                selectedFamilyMembers.map((member) => (
                  <li key={member.id} className="flex items-center justify-between gap-3 rounded-xl bg-white px-2 py-1.5">
                    <span>{member.nombre}</span>
                    <span className="text-xs text-[#7c5e3c]">Mesa {member.mesa ?? '—'}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
        )}
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tableGroups.map(({ mesa, invitees: mesaInvitees }) => (
          <div
            key={mesa}
            className="rounded-2xl border border-[#d7c6a7] bg-[#fffaf2] p-3 text-center shadow-sm"
          >
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#7c5e3c]">Mesa</p>
            <p className="mt-2 text-xl font-semibold text-[#2a2418]">{mesa}</p>
            <p className="mt-1 text-xs text-[#7c5e3c]">{mesaInvitees.length} invitado{mesaInvitees.length === 1 ? '' : 's'}</p>
          </div>
        ))}
      </div>

      {importMessage && (
        <div className="mb-4 rounded-xl border border-[#d4b483]/30 bg-[#fff8ee] px-3 py-2 text-sm text-[#5f4735]">
          {importMessage}
        </div>
      )}

      <div className="max-h-80 overflow-auto rounded-2xl border border-[#e6d5b8] bg-white">
        {isLoading ? (
          <div className="p-4 text-sm text-[#7c5e3c]">Cargando invitados…</div>
        ) : filteredInvitees.length === 0 ? (
          <div className="p-4 text-sm text-[#7c5e3c]">
            {invitees.length === 0 ? 'Todavía no hay invitados cargados.' : 'No hay invitados con esos filtros.'}
          </div>
        ) : (
          <ul className="divide-y divide-[#f2e7d8]">
            {filteredInvitees.map((invitee) => {
              const isSelected = selectedIds.includes(invitee.id);
              const isEditing = editingId === invitee.id;
              const isConfirmed = invitee.asistira === true;
              const isChild = invitee.es_nino === true;
              const isPaid = invitee.pagado === true;
              const isUpdatingStatus = updatingStatusIds.has(invitee.id);

              return (
                <li
                  key={invitee.id}
                  className={`rounded-2xl border p-3 shadow-sm transition-colors ${
                    isChild
                      ? 'border-slate-300 bg-slate-50'
                      : isPaid
                      ? 'border-emerald-400 bg-emerald-50'
                      : 'border-red-300 bg-red-50'
                  }`}
                >
                  <div
                    className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                      isChild
                        ? 'border-slate-300 bg-slate-100 text-slate-800'
                        : isPaid
                        ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                        : 'border-red-300 bg-red-100 text-red-900'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {isChild ? (
                        <Baby className="h-5 w-5" />
                      ) : isPaid ? (
                        <Check className="h-5 w-5" />
                      ) : (
                        <CircleAlert className="h-5 w-5" />
                      )}
                      <span className="text-sm font-bold uppercase tracking-[0.12em]">
                        {isChild ? 'Niño/a · no abona' : isPaid ? 'Pago registrado' : 'Pago pendiente'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!isChild && (
                        <button
                          type="button"
                          onClick={() => void togglePaymentStatus(invitee)}
                          disabled={isUpdatingStatus}
                          className={`rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-white disabled:cursor-wait disabled:opacity-60 ${
                            isPaid
                              ? 'bg-emerald-800 hover:bg-emerald-900'
                              : 'bg-red-700 hover:bg-red-800'
                          }`}
                        >
                          {isUpdatingStatus ? 'Actualizando…' : isPaid ? 'Desmarcar pago' : 'Marcar pagado'}
                        </button>
                      )}
                      <label
                        className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[9px] font-semibold uppercase tracking-[0.12em] ${
                          isChild
                            ? 'border-slate-400 bg-white text-slate-800'
                            : 'border-slate-300 bg-white/80 text-slate-700'
                        } ${isUpdatingStatus ? 'cursor-wait opacity-60' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={isChild}
                          onChange={() => void toggleChildStatus(invitee)}
                          disabled={isUpdatingStatus}
                          className="h-4 w-4 accent-slate-600"
                        />
                        Niño/a
                      </label>
                    </div>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleInvitee(invitee.id)}
                      className={`flex-1 text-left ${isSelected ? 'text-[#3a3022]' : 'text-[#5d4b3a]'}`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-medium">{invitee.nombre}</span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.2em] ${
                              isConfirmed
                                ? 'bg-[#e8f0e4] text-[#4f6c3c]'
                                : 'bg-[#f2e9e1] text-[#8a6a52]'
                            }`}
                          >
                            {isConfirmed ? 'Confirmado' : 'Pendiente'}
                          </span>
                        </div>
                      </div>
                      <div className="mt-1 text-xs text-[#7c5e3c]">
                        {invitee.mesa ? `Mesa ${invitee.mesa} • ` : 'Sin mesa • '}
                        {invitee.telefono ? invitee.telefono : 'Sin teléfono'}
                        {invitee.email ? ` • ${invitee.email}` : ''}
                      </div>
                    </button>
                    <div className="flex flex-col items-end gap-2">
                      <label className="flex items-center gap-2 rounded-full border border-[#d4b483]/35 bg-[#fffdf9] px-2 py-1 text-[9px] uppercase tracking-[0.18em] text-[#5d4b3a]">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleInvitee(invitee.id)}
                          className="h-4 w-4 accent-[#b08968]"
                        />
                        Seleccionar
                      </label>
                      <label
                        className={`flex items-center gap-2 rounded-full border px-2 py-1 text-[9px] uppercase tracking-[0.18em] ${
                          invitee.invitacion_enviada
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-amber-200 bg-amber-50 text-amber-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(invitee.invitacion_enviada)}
                          onChange={() => void toggleInvitationSent(invitee)}
                          className={`h-4 w-4 ${
                            invitee.invitacion_enviada ? 'accent-emerald-600' : 'accent-amber-600'
                          }`}
                        />
                        {invitee.invitacion_enviada ? 'Invitación enviada' : 'Envío pendiente'}
                      </label>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => startEditing(invitee)}
                      className="rounded-full border border-[#d4b483]/30 bg-[#f4ebdf] px-2.5 py-1 text-[10px] uppercase tracking-[0.2em] text-[#4d3d2a]"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteInvitee(invitee.id)}
                      className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[10px] uppercase tracking-[0.2em] text-red-700"
                    >
                      Borrar
                    </button>
                  </div>

                  {isEditing && (
                    <div className="mt-3 rounded-2xl border border-[#e0d0b0] bg-[#fffdf9] p-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
                          Nombre
                          <input
                            type="text"
                            value={draftInvitee.nombre}
                            onChange={(e) => setDraftInvitee((current) => ({ ...current, nombre: e.target.value }))}
                            className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-white px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
                          />
                        </label>
                        <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
                          Email
                          <input
                            type="email"
                            value={draftInvitee.email}
                            onChange={(e) => setDraftInvitee((current) => ({ ...current, email: e.target.value }))}
                            className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-white px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
                          />
                        </label>
                        <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
                          Teléfono
                          <input
                            type="text"
                            value={draftInvitee.telefono}
                            onChange={(e) => setDraftInvitee((current) => ({ ...current, telefono: e.target.value }))}
                            className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-white px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
                          />
                        </label>
                        <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
                          Mesa
                          <select
                            value={draftInvitee.mesa ?? ''}
                            onChange={(e) =>
                              setDraftInvitee((current) => ({
                                ...current,
                                mesa: e.target.value === '' ? null : Number(e.target.value),
                              }))
                            }
                            className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-white px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
                          >
                            <option value="">Sin mesa</option>
                            {Array.from({ length: TABLE_COUNT }, (_, index) => (
                              <option key={index + 1} value={index + 1}>
                                Mesa {index + 1}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
                          Familia / lista
                          <input
                            type="text"
                            value={draftInvitee.familia || draftInvitee.lista || ''}
                            onChange={(e) =>
                              setDraftInvitee((current) => ({
                                ...current,
                                familia: e.target.value,
                                lista: e.target.value,
                                grupo: e.target.value,
                              }))
                            }
                            className="mt-1 w-full rounded-xl border border-[#e0d0b0] bg-white px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
                          />
                        </label>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
                          <input
                            type="checkbox"
                            checked={draftInvitee.asistira}
                            onChange={(e) =>
                              setDraftInvitee((current) => ({ ...current, asistira: e.target.checked }))
                            }
                            className="h-4 w-4 accent-[#b08968]"
                          />
                          Seleccionar
                        </label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={saveInvitee}
                            className="rounded-full bg-[#2a2418] px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] text-[#f9f4ee]"
                          >
                            Guardar
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-full border border-[#d4b483]/30 bg-white px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] text-[#4d3d2a]"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );

  if (adminOnly) {
    return (
      <div className="min-h-screen bg-[#2a2418] px-4 py-8 text-[#f9f4ee]">
        <div className="mx-auto max-w-6xl rounded-[2rem] border border-[#d4b483]/20 bg-[#f8f1e7] p-4 text-left shadow-[0_20px_40px_rgba(0,0,0,0.2)] sm:p-6">
          <div className="mb-6 flex items-center justify-between gap-4">
            <div>
              <p className="text-[10px] uppercase tracking-[0.3em] text-[#7c5e3c]">Acceso</p>
              <h2 className="text-2xl font-semibold text-[#2a2418]">Panel administrativo</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                window.location.hash = '';
              }}
              className="rounded-full border border-[#d4b483]/40 bg-[#2a2418] px-3 py-2 text-[10px] uppercase tracking-[0.2em] text-[#f9f4ee]"
            >
              Volver a invitación
            </button>
          </div>

          {!isAuthenticated ? (
            <div className="mx-auto max-w-md rounded-[2rem] border border-[#d4b483]/25 bg-[#f8f1e7] p-4 text-left shadow-[0_20px_40px_rgba(0,0,0,0.2)] sm:p-6">
              <div className="mb-4 flex items-center justify-center gap-2 text-[#3a3022]">
                <LockKeyhole className="h-5 w-5 text-[#b08968]" />
                <h3 className="text-lg font-semibold">Acceso administrativo</h3>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
                    Usuario
                  </label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-xl border border-[#e0d0b0] bg-white px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
                    placeholder="admin"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs uppercase tracking-[0.2em] text-[#7c5e3c]">
                    Contraseña
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-[#e0d0b0] bg-white px-3 py-2 text-sm text-[#3a3022] outline-none focus:border-[#d4b483]"
                    placeholder="••••••••"
                  />
                </div>

                {loginError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    {loginError}
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full rounded-full bg-[#2a2418] px-4 py-3 text-xs font-medium uppercase tracking-[0.25em] text-[#f9f4ee] transition hover:bg-[#3b3128]"
                >
                  Ingresar
                </button>
              </form>
            </div>
          ) : (
            adminVehicle
          )}
        </div>
      </div>
    );
  }

  return (
    <footer className="relative bg-[#2a2418] py-20 text-center">
      <div className="absolute inset-0 opacity-5">
        <div className="absolute left-1/2 top-1/2 h-96 w-96 -translate-x-1/2 -translate-y-1/2 rounded-full border-[40px] border-[#d4b483]" />
      </div>

      <div className="relative z-10 mx-auto max-w-xl px-6">
        <p className="font-['Cormorant_Garamond'] text-sm uppercase tracking-[0.4em] text-[#d4b483] mb-6">
          Con todo nuestro amor
        </p>

        <h2 className="font-['Cormorant_Garamond'] text-4xl sm:text-5xl font-light italic text-[#faf6ef] mb-3">
          Belén &amp; Facundo
        </h2>

        <p className="text-[#d4b483] tracking-widest text-lg mb-10">
          30 · 01 · 2027
        </p>

        <div className="mb-10 flex items-center justify-center gap-4">
          <span className="h-px w-12 bg-[#d4b483]/40" />
          <p className="font-['Cormorant_Garamond'] text-lg italic text-[#faf6ef]/80">
            #{weddingConfig.hashtag}
          </p>
          <span className="h-px w-12 bg-[#d4b483]/40" />
        </div>

        <a
          href={`mailto:${weddingConfig.email}`}
          className="inline-flex items-center gap-2 text-sm text-[#d4b483]/70 transition-colors hover:text-[#d4b483]"
        >
          <Mail className="h-4 w-4" />
          {weddingConfig.email}
        </a>

        <p className="mt-10 flex items-center justify-center gap-1.5 text-xs text-[#faf6ef]/40">
          Hecho con
          <Heart className="h-3 w-3 fill-[#d4b483] text-[#d4b483]" />
          para compartir nuestro día
        </p>
      </div>
    </footer>
  );
}
