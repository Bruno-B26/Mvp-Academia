// lib/risk-engine.ts
// Motor de risco do GymRetention
// Roda diariamente via /api/cron/risk-engine
// Classifica cada aluno em: healthy | attention | high_risk

import { PrismaClient, RiskScore, Member, RiskRule } from "@prisma/client";
import { differenceInDays, isToday } from "date-fns";
import { toZonedTime } from "date-fns-tz";

const prisma = new PrismaClient();

// ─── TIPOS ────────────────────────────────────────────────────────

interface MemberRiskInput {
  memberId: string;
  daysAbsent: number;
  avgFrequency30d: number; // visitas/semana últimos 30 dias
  avgFrequency7d: number;  // visitas/semana últimos 7 dias
  paymentDaysOverdue: number;
  unansweredContacts: number;
  optOut: boolean;
}

interface RiskResult {
  memberId: string;
  score: RiskScore;
  reasons: string[];
  daysAbsent: number;
  avgFrequency: number;
}

// ─── LÓGICA DE RISCO (regras padrão do sistema) ───────────────────
// Regras customizadas por tenant (RiskRule) sobrepõem as padrão

function evaluateDefaultRules(input: MemberRiskInput): RiskResult {
  const reasons: string[] = [];
  let score: RiskScore = "healthy";

  if (input.optOut) {
    return { memberId: input.memberId, score: "healthy", reasons: [], daysAbsent: input.daysAbsent, avgFrequency: input.avgFrequency7d };
  }

  // ── Sinal: ausência ────────────────────────────────────────────
  if (input.daysAbsent >= 14) {
    score = "high_risk";
    reasons.push(`Ausente há ${input.daysAbsent} dias`);
  } else if (input.daysAbsent >= 7) {
    if (score !== "high_risk") score = "attention";
    reasons.push(`Ausente há ${input.daysAbsent} dias`);
  }

  // ── Sinal: queda de frequência ─────────────────────────────────
  if (input.avgFrequency30d > 0) {
    const drop = (input.avgFrequency30d - input.avgFrequency7d) / input.avgFrequency30d;
    if (drop >= 0.4) {
      if (score !== "high_risk") score = "attention";
      reasons.push(`Queda de ${Math.round(drop * 100)}% na frequência`);
    }
  }

  // ── Sinal: inadimplência ───────────────────────────────────────
  if (input.paymentDaysOverdue >= 4) {
    score = "high_risk";
    reasons.push(`Pagamento vencido há ${input.paymentDaysOverdue} dias`);
  } else if (input.paymentDaysOverdue >= 1) {
    if (score !== "high_risk") score = "attention";
    reasons.push(`Pagamento vencido há ${input.paymentDaysOverdue} dias`);
  }

  // ── Sinal: sem resposta recorrente ─────────────────────────────
  if (input.unansweredContacts >= 2) {
    score = "high_risk";
    reasons.push(`${input.unansweredContacts} contatos sem resposta`);
  }

  return {
    memberId: input.memberId,
    score,
    reasons,
    daysAbsent: input.daysAbsent,
    avgFrequency: input.avgFrequency7d,
  };
}

// ─── AVALIA REGRAS CUSTOMIZADAS DO TENANT ─────────────────────────

function evaluateCustomRules(input: MemberRiskInput, rules: RiskRule[]): RiskScore | null {
  const activeRules = rules
    .filter((r) => r.active)
    .sort((a, b) => b.priority - a.priority); // maior prioridade primeiro

  for (const rule of activeRules) {
    const conditions = rule.conditions as Array<{
      field: string;
      operator: "gte" | "lte" | "gt" | "lt" | "eq";
      value: number;
    }>;

    const allMatch = conditions.every((cond) => {
      const fieldValue = (input as Record<string, number>)[cond.field] ?? 0;
      switch (cond.operator) {
        case "gte": return fieldValue >= cond.value;
        case "lte": return fieldValue <= cond.value;
        case "gt":  return fieldValue > cond.value;
        case "lt":  return fieldValue < cond.value;
        case "eq":  return fieldValue === cond.value;
        default:    return false;
      }
    });

    if (allMatch) return rule.resultScore;
  }

  return null;
}

// ─── COLETA DADOS DO MEMBRO ───────────────────────────────────────

async function collectMemberData(member: Member, now: Date): Promise<MemberRiskInput> {
  const memberId = member.id;

  // Último check-in
  const lastCheckin = await prisma.checkin.findFirst({
    where: { memberId },
    orderBy: { checkedInAt: "desc" },
  });

  const daysAbsent = lastCheckin
    ? differenceInDays(now, lastCheckin.checkedInAt)
    : 999; // nunca apareceu

  // Frequência 30 dias vs 7 dias
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const sevenDaysAgo  = new Date(now.getTime() - 7  * 24 * 60 * 60 * 1000);

  const [checkins30d, checkins7d] = await Promise.all([
    prisma.checkin.count({ where: { memberId, checkedInAt: { gte: thirtyDaysAgo } } }),
    prisma.checkin.count({ where: { memberId, checkedInAt: { gte: sevenDaysAgo } } }),
  ]);

  const avgFrequency30d = (checkins30d / 30) * 7; // visitas/semana
  const avgFrequency7d  = (checkins7d  / 7)  * 7;

  // Inadimplência
  const overduePayment = await prisma.payment.findFirst({
    where: { memberId, status: "overdue" },
    orderBy: { dueDate: "asc" },
  });

  const paymentDaysOverdue = overduePayment
    ? differenceInDays(now, overduePayment.dueDate)
    : 0;

  // Contatos sem resposta
  const unansweredContacts = await prisma.contactEvent.count({
    where: { memberId, outcome: "no_response" },
  });

  return {
    memberId,
    daysAbsent,
    avgFrequency30d,
    avgFrequency7d,
    paymentDaysOverdue,
    unansweredContacts,
    optOut: member.optOut,
  };
}

// ─── FUNÇÃO PRINCIPAL — chamada pelo cron ─────────────────────────

export async function runRiskEngine(tenantId?: string): Promise<{
  processed: number;
  updated: number;
  errors: number;
}> {
  const now = new Date();
  let processed = 0;
  let updated = 0;
  let errors = 0;

  // Busca tenants ativos (ou um específico)
  const tenants = await prisma.tenant.findMany({
    where: tenantId ? { id: tenantId, active: true } : { active: true },
    include: { riskRules: { where: { active: true } } },
  });

  for (const tenant of tenants) {
    // Busca membros ativos do tenant
    const members = await prisma.member.findMany({
      where: { tenantId: tenant.id, status: "active" },
    });

    for (const member of members) {
      try {
        processed++;
        const input = await collectMemberData(member, now);
        const defaultResult = evaluateDefaultRules(input);

        // Regras customizadas sobrepõem as padrão
        const customScore = evaluateCustomRules(input, tenant.riskRules);
        const finalScore = customScore ?? defaultResult.score;

        // Só atualiza se mudou (evita writes desnecessários)
        if (member.riskScore !== finalScore || member.daysAbsent !== input.daysAbsent) {
          await prisma.member.update({
            where: { id: member.id },
            data: {
              riskScore: finalScore,
              riskUpdatedAt: now,
              daysAbsent: input.daysAbsent,
              avgFrequency: input.avgFrequency7d,
            },
          });
          updated++;
        }
      } catch (err) {
        errors++;
        console.error(`[RiskEngine] Erro ao processar membro ${member.id}:`, err);
      }
    }
  }

  console.log(`[RiskEngine] Concluído — processados: ${processed}, atualizados: ${updated}, erros: ${errors}`);
  return { processed, updated, errors };
}
