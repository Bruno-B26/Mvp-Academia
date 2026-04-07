// prisma/seed.ts
// Popula o banco com dados de desenvolvimento
// Execute com: npm run db:seed

import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  console.log("🌱 Iniciando seed...");

  // ── Tenant ──────────────────────────────────────────────────────
  const tenant = await prisma.tenant.upsert({
    where: { slug: "academia-chapeco" },
    update: {},
    create: {
      name: "Academia Chapecó",
      slug: "academia-chapeco",
      timezone: "America/Sao_Paulo",
      activeConnector: "nextfit",
      connectorCredentials: { apiKey: "dev-fake-api-key" },
    },
  });
  console.log(`✅ Tenant: ${tenant.name}`);

  // ── Usuário admin ───────────────────────────────────────────────
  const passwordHash = await bcrypt.hash("senha123", 10);
  const user = await prisma.user.upsert({
    where: { tenantId_email: { tenantId: tenant.id, email: "gestor@academia.com" } },
    update: {},
    create: {
      tenantId: tenant.id,
      name: "Gestor Academia",
      email: "gestor@academia.com",
      password: passwordHash,
      role: "admin",
    },
  });
  console.log(`✅ Usuário: ${user.email}`);

  // ── Templates padrão ─────────────────────────────────────────────
  const templates = [
    { triggerType: "absence_7d" as const,  name: "Ausência 7 dias",      body: "Olá {{nome}}! 😊 Sentimos sua falta por aqui. Está tudo bem? Estamos aqui para ajudar no que precisar. Nos vemos em breve? 💪" },
    { triggerType: "absence_14d" as const, name: "Ausência 14 dias",     body: "Olá {{nome}}! Faz {{dias}} dias que não te vemos por aqui e ficamos preocupados. Podemos conversar? Estamos à disposição!" },
    { triggerType: "overdue_3d" as const,  name: "Pagamento vencido",    body: "Olá {{nome}}! Notamos que sua mensalidade do plano {{plano}} está em aberto. Qualquer dúvida, é só nos chamar. 🙂" },
    { triggerType: "birthday" as const,    name: "Aniversário",          body: "Feliz aniversário, {{nome}}! 🎉🎂 Que esse novo ano seja incrível! A academia te espera para comemorar com um treino especial!" },
    { triggerType: "one_month_milestone" as const, name: "1 mês de academia", body: "Parabéns, {{nome}}! 🏆 Você completou 1 mês aqui na academia! Isso é incrível. Continue assim — cada treino conta!" },
  ];

  for (const tmpl of templates) {
    await prisma.messageTemplate.upsert({
      where: { id: `default-${tmpl.triggerType}` },
      update: {},
      create: {
        id: `default-${tmpl.triggerType}`,
        tenantId: null, // null = global
        ...tmpl,
        isDefault: true,
        active: true,
      },
    });
  }
  console.log(`✅ ${templates.length} templates padrão criados`);

  // ── Regras de risco padrão ───────────────────────────────────────
  const rules = [
    { name: "Atenção – Queda de frequência",    resultScore: "attention" as const, priority: 1, conditions: [{ field: "avgFrequency7d", operator: "lt", value: 1.5 }] },
    { name: "Atenção – Ausência moderada",       resultScore: "attention" as const, priority: 2, conditions: [{ field: "daysAbsent", operator: "gte", value: 7 }] },
    { name: "Atenção – Pagamento atrasado",      resultScore: "attention" as const, priority: 2, conditions: [{ field: "paymentDaysOverdue", operator: "gte", value: 1 }] },
    { name: "Risco Alto – Ausência prolongada",  resultScore: "high_risk" as const, priority: 3, conditions: [{ field: "daysAbsent", operator: "gte", value: 14 }] },
    { name: "Risco Alto – Inadimplência grave",  resultScore: "high_risk" as const, priority: 4, conditions: [{ field: "paymentDaysOverdue", operator: "gte", value: 4 }] },
    { name: "Risco Alto – Sem resposta",         resultScore: "high_risk" as const, priority: 5, conditions: [{ field: "unansweredContacts", operator: "gte", value: 2 }] },
  ];

  for (const rule of rules) {
    await prisma.riskRule.create({
      data: { tenantId: tenant.id, ...rule, active: true },
    }).catch(() => {}); // ignora se já existe
  }
  console.log(`✅ ${rules.length} regras de risco criadas`);

  // ── Automações padrão ───────────────────────────────────────────
  const automations = [
    { name: "Mensagem automática – Atenção",         triggerType: "absence_7d" as const,  action: "send_message" as const, delayMinutes: 1440 },
    { name: "Notificação para atendente – Risco Alto", triggerType: "absence_14d" as const, action: "notify_staff" as const, delayMinutes: 0 },
    { name: "Lembrete de pagamento",                  triggerType: "overdue_3d" as const,  action: "send_message" as const, delayMinutes: 0 },
    { name: "Mensagem de aniversário",                triggerType: "birthday" as const,     action: "send_message" as const, delayMinutes: 0 },
  ];

  for (const auto of automations) {
    await prisma.automation.create({
      data: { tenantId: tenant.id, ...auto, active: true },
    }).catch(() => {});
  }
  console.log(`✅ ${automations.length} automações criadas`);

  // ── Membros de desenvolvimento ──────────────────────────────────
  const devMembers = [
    { externalId: "dev-001", name: "Ana Silva",        phone: "+5549911110001", email: "ana@dev.com",     planName: "Plano Premium",       status: "active" as const },
    { externalId: "dev-002", name: "Carlos Mendes",    phone: "+5549911110002", email: "carlos@dev.com",  planName: "Plano Básico",         status: "active" as const },
    { externalId: "dev-003", name: "Mariana Costa",    phone: "+5549911110003", email: "mariana@dev.com", planName: "Plano Premium",        status: "active" as const },
    { externalId: "dev-004", name: "João Pedro",       phone: "+5549911110004", email: "joao@dev.com",    planName: "Plano Intermediário",  status: "active" as const },
    { externalId: "dev-005", name: "Beatriz Santos",   phone: "+5549911110005", email: "bia@dev.com",     planName: "Plano Básico",         status: "active" as const },
  ];

  const now = new Date();
  for (const m of devMembers) {
    const member = await prisma.member.upsert({
      where: { tenantId_externalId: { tenantId: tenant.id, externalId: m.externalId } },
      update: {},
      create: { tenantId: tenant.id, ...m, startedAt: new Date("2024-01-14") },
    });

    // Simula check-ins (últimos 30 dias, com ausência nos últimos 9 para Ana)
    if (m.externalId === "dev-001") {
      // Ana: ausente há 9 dias
      for (let d = 30; d >= 10; d--) {
        const date = new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
        await prisma.checkin.create({
          data: { memberId: member.id, tenantId: tenant.id, checkedInAt: date, source: "catraca", externalId: `ci-001-${d}` },
        }).catch(() => {});
      }
      // Pagamento vencido
      await prisma.payment.create({
        data: { memberId: member.id, externalId: "pay-001-late", dueDate: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000), amount: 199.90, status: "overdue" },
      }).catch(() => {});
    }
  }
  console.log(`✅ ${devMembers.length} membros de dev criados`);

  console.log("\n🎉 Seed concluído com sucesso!");
  console.log(`\n   Login: gestor@academia.com`);
  console.log(`   Senha: senha123\n`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
