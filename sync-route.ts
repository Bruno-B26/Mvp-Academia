// app/api/cron/sync/route.ts
// Sincronização com sistemas de gestão — roda a cada hora via Vercel Cron
// Protegido por CRON_SECRET para evitar chamadas não autorizadas

import { NextRequest, NextResponse } from "next/server";
import { PrismaClient, Connector } from "@prisma/client";
import { nextfitConnector, ConnectorCredentials } from "@/lib/connectors/nextfit";
import type { GymConnector, CanonicalMember, CanonicalCheckin, CanonicalPayment } from "@/lib/connectors/nextfit";

const prisma = new PrismaClient();

// ─── ROTEAMENTO DE CONECTORES ─────────────────────────────────────

function getConnector(connector: Connector): GymConnector | null {
  switch (connector) {
    case "nextfit":  return nextfitConnector;
    // case "tecnofit": return tecnofitConnector;  // implementar na Fase 2
    // case "evo":      return evoConnector;        // implementar na Fase 2
    default:         return null;
  }
}

// ─── SINCRONIZAÇÃO DE MEMBROS ─────────────────────────────────────

async function syncMembers(tenantId: string, members: CanonicalMember[]) {
  let created = 0;
  let updated = 0;

  for (const member of members) {
    const result = await prisma.member.upsert({
      where: { tenantId_externalId: { tenantId, externalId: member.externalId } },
      create: {
        tenantId,
        externalId: member.externalId,
        name: member.name,
        phone: member.phone,
        email: member.email,
        birthdate: member.birthdate,
        planName: member.planName,
        startedAt: member.startedAt,
        status: member.status,
      },
      update: {
        name: member.name,
        phone: member.phone,
        email: member.email,
        planName: member.planName,
        status: member.status,
        updatedAt: new Date(),
      },
    });

    // Prisma upsert não distingue create/update diretamente
    // Workaround: verificar se createdAt ≈ updatedAt
    const isNew = Math.abs(result.createdAt.getTime() - result.updatedAt.getTime()) < 1000;
    isNew ? created++ : updated++;
  }

  return { created, updated };
}

// ─── SINCRONIZAÇÃO DE CHECKINS ────────────────────────────────────

async function syncCheckins(tenantId: string, checkins: CanonicalCheckin[]) {
  let inserted = 0;

  for (const checkin of checkins) {
    if (!checkin.externalId) continue;

    // Busca o membro pelo externalId
    const member = await prisma.member.findUnique({
      where: { tenantId_externalId: { tenantId, externalId: checkin.memberExternalId } },
    });
    if (!member) continue;

    // Upsert para evitar duplicatas
    const existing = await prisma.checkin.findUnique({
      where: { memberId_externalId: { memberId: member.id, externalId: checkin.externalId } },
    });

    if (!existing) {
      await prisma.checkin.create({
        data: {
          memberId: member.id,
          tenantId,
          checkedInAt: checkin.checkedInAt,
          source: checkin.source,
          externalId: checkin.externalId,
        },
      });
      inserted++;
    }
  }

  return { inserted };
}

// ─── SINCRONIZAÇÃO DE PAGAMENTOS ──────────────────────────────────

async function syncPayments(tenantId: string, payments: CanonicalPayment[]) {
  let created = 0;
  let updated = 0;

  for (const payment of payments) {
    if (!payment.externalId) continue;

    const member = await prisma.member.findUnique({
      where: { tenantId_externalId: { tenantId, externalId: payment.memberExternalId } },
    });
    if (!member) continue;

    await prisma.payment.upsert({
      where: { memberId_externalId: { memberId: member.id, externalId: payment.externalId } },
      create: {
        memberId: member.id,
        externalId: payment.externalId,
        dueDate: payment.dueDate,
        amount: payment.amount,
        status: payment.status,
        paidAt: payment.paidAt,
      },
      update: {
        status: payment.status,
        paidAt: payment.paidAt,
        updatedAt: new Date(),
      },
    });
  }

  return { created, updated };
}

// ─── HANDLER DO CRON ──────────────────────────────────────────────

export async function GET(req: NextRequest) {
  // Verifica o secret do cron
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const results: Array<{
    tenantId: string;
    tenantName: string;
    status: "success" | "error" | "skipped";
    error?: string;
    members?: { created: number; updated: number };
    checkins?: { inserted: number };
    payments?: { created: number; updated: number };
  }> = [];

  const tenants = await prisma.tenant.findMany({
    where: { active: true, activeConnector: { not: null } },
  });

  for (const tenant of tenants) {
    if (!tenant.activeConnector || !tenant.connectorCredentials) {
      results.push({ tenantId: tenant.id, tenantName: tenant.name, status: "skipped" });
      continue;
    }

    try {
      const connector = getConnector(tenant.activeConnector);
      if (!connector) {
        results.push({ tenantId: tenant.id, tenantName: tenant.name, status: "skipped" });
        continue;
      }

      const credentials = tenant.connectorCredentials as ConnectorCredentials;
      const since = tenant.lastSyncAt ?? undefined;

      // Busca dados do sistema externo
      const [members, checkins, payments] = await Promise.all([
        connector.fetchMembers(credentials),
        connector.fetchCheckins(credentials, since),
        connector.fetchPayments(credentials, since),
      ]);

      // Sincroniza
      const memberResult  = await syncMembers(tenant.id, members);
      const checkinResult = await syncCheckins(tenant.id, checkins);
      const paymentResult = await syncPayments(tenant.id, payments);

      // Atualiza timestamp da última sync
      await prisma.tenant.update({
        where: { id: tenant.id },
        data: { lastSyncAt: new Date() },
      });

      results.push({
        tenantId: tenant.id,
        tenantName: tenant.name,
        status: "success",
        members: memberResult,
        checkins: checkinResult,
        payments: paymentResult,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      console.error(`[Sync] Erro no tenant ${tenant.id}:`, err);
      results.push({
        tenantId: tenant.id,
        tenantName: tenant.name,
        status: "error",
        error: message,
      });
    }
  }

  return NextResponse.json({
    syncedAt: new Date().toISOString(),
    results,
  });
}
