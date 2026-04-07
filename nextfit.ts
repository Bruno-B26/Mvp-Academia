// lib/connectors/nextfit.ts
// Conector para o sistema Next Fit
// Implementa o adapter pattern — exporta a mesma interface de todos os conectores
// O motor de risco e o cron de sync nunca chamam a API do Next Fit diretamente

import axios from "axios";

const BASE_URL = process.env.NEXTFIT_API_BASE ?? "https://api.nextfit.com.br/v1";

// ─── TIPOS CANÔNICOS (modelo interno do GymRetention) ─────────────

export interface CanonicalMember {
  externalId: string;
  name: string;
  phone: string;
  email?: string;
  birthdate?: Date;
  planName?: string;
  startedAt?: Date;
  status: "active" | "inactive" | "cancelled" | "blocked";
}

export interface CanonicalCheckin {
  externalId: string;
  memberExternalId: string;
  checkedInAt: Date;
  source: "catraca" | "app" | "manual";
}

export interface CanonicalPayment {
  externalId: string;
  memberExternalId: string;
  dueDate: Date;
  amount: number;
  status: "pending" | "paid" | "overdue" | "cancelled";
  paidAt?: Date;
}

export interface ConnectorCredentials {
  apiKey: string;
  instanceId?: string;
}

// ─── INTERFACE DO CONECTOR (todos os conectores devem implementar) ─

export interface GymConnector {
  fetchMembers(credentials: ConnectorCredentials): Promise<CanonicalMember[]>;
  fetchCheckins(credentials: ConnectorCredentials, since?: Date): Promise<CanonicalCheckin[]>;
  fetchPayments(credentials: ConnectorCredentials, since?: Date): Promise<CanonicalPayment[]>;
}

// ─── MAPEAMENTO DE STATUS ──────────────────────────────────────────

function mapMemberStatus(nextfitStatus: string): CanonicalMember["status"] {
  const map: Record<string, CanonicalMember["status"]> = {
    ativo: "active",
    inativo: "inactive",
    cancelado: "cancelled",
    bloqueado: "blocked",
    active: "active",
    inactive: "inactive",
    cancelled: "cancelled",
    blocked: "blocked",
  };
  return map[nextfitStatus?.toLowerCase()] ?? "active";
}

function mapPaymentStatus(nextfitStatus: string): CanonicalPayment["status"] {
  const map: Record<string, CanonicalPayment["status"]> = {
    pago: "paid",
    pendente: "pending",
    vencido: "overdue",
    cancelado: "cancelled",
    paid: "paid",
    pending: "pending",
    overdue: "overdue",
    cancelled: "cancelled",
  };
  return map[nextfitStatus?.toLowerCase()] ?? "pending";
}

// ─── CLIENTE HTTP ──────────────────────────────────────────────────

function createClient(apiKey: string) {
  return axios.create({
    baseURL: BASE_URL,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    timeout: 30_000,
  });
}

// ─── IMPLEMENTAÇÃO DO CONECTOR NEXT FIT ───────────────────────────

export const nextfitConnector: GymConnector = {

  async fetchMembers(credentials) {
    const client = createClient(credentials.apiKey);
    const members: CanonicalMember[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
      const response = await client.get("/clients", {
        params: { page, per_page: 100 },
      });

      const data = response.data?.data ?? response.data ?? [];

      for (const item of data) {
        members.push({
          externalId: String(item.id),
          name: item.name ?? item.nome,
          phone: normalizePhone(item.phone ?? item.telefone ?? item.celular ?? ""),
          email: item.email ?? undefined,
          birthdate: item.birthdate ?? item.data_nascimento
            ? new Date(item.birthdate ?? item.data_nascimento)
            : undefined,
          planName: item.plan?.name ?? item.plano?.nome ?? undefined,
          startedAt: item.created_at ?? item.data_cadastro
            ? new Date(item.created_at ?? item.data_cadastro)
            : undefined,
          status: mapMemberStatus(item.status ?? item.situacao ?? "active"),
        });
      }

      // Paginação
      const pagination = response.data?.meta ?? response.data?.pagination;
      hasMore = pagination
        ? page < (pagination.last_page ?? pagination.total_pages ?? 1)
        : data.length === 100;
      page++;

      // Rate limit safety
      if (hasMore) await sleep(200);
    }

    return members;
  },

  async fetchCheckins(credentials, since) {
    const client = createClient(credentials.apiKey);
    const checkins: CanonicalCheckin[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
      const params: Record<string, unknown> = { page, per_page: 100 };
      if (since) params.start_date = since.toISOString().split("T")[0];

      const response = await client.get("/checkins", { params });
      const data = response.data?.data ?? response.data ?? [];

      for (const item of data) {
        checkins.push({
          externalId: String(item.id),
          memberExternalId: String(item.client_id ?? item.cliente_id),
          checkedInAt: new Date(item.checked_in_at ?? item.data_entrada ?? item.created_at),
          source: "catraca", // Next Fit não distingue a fonte no MVP
        });
      }

      const pagination = response.data?.meta ?? response.data?.pagination;
      hasMore = pagination
        ? page < (pagination.last_page ?? pagination.total_pages ?? 1)
        : data.length === 100;
      page++;

      if (hasMore) await sleep(200);
    }

    return checkins;
  },

  async fetchPayments(credentials, since) {
    const client = createClient(credentials.apiKey);
    const payments: CanonicalPayment[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
      const params: Record<string, unknown> = { page, per_page: 100 };
      if (since) params.start_date = since.toISOString().split("T")[0];

      const response = await client.get("/financial/receivables", { params });
      const data = response.data?.data ?? response.data ?? [];

      for (const item of data) {
        payments.push({
          externalId: String(item.id),
          memberExternalId: String(item.client_id ?? item.cliente_id),
          dueDate: new Date(item.due_date ?? item.data_vencimento),
          amount: parseFloat(item.amount ?? item.valor ?? "0"),
          status: mapPaymentStatus(item.status ?? item.situacao ?? "pending"),
          paidAt: item.paid_at ?? item.data_pagamento
            ? new Date(item.paid_at ?? item.data_pagamento)
            : undefined,
        });
      }

      const pagination = response.data?.meta ?? response.data?.pagination;
      hasMore = pagination
        ? page < (pagination.last_page ?? pagination.total_pages ?? 1)
        : data.length === 100;
      page++;

      if (hasMore) await sleep(200);
    }

    return payments;
  },
};

// ─── UTILS ────────────────────────────────────────────────────────

function normalizePhone(phone: string): string {
  // Remove tudo que não for número
  const digits = phone.replace(/\D/g, "");
  // Adiciona código do Brasil se não tiver
  if (digits.length === 11) return `+55${digits}`;
  if (digits.length === 13 && digits.startsWith("55")) return `+${digits}`;
  return `+55${digits}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
