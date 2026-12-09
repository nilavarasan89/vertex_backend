const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const requiredVariables = ['DATABASE_URL', 'SEED_USER_EMAIL', 'SEED_USER_PASSWORD', 'SEED_USER_NAME'];
const missingVariables = requiredVariables.filter((name) => !process.env[name]);

if (missingVariables.length > 0) {
  throw new Error(`Missing required environment variables: ${missingVariables.join(', ')}`);
}

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DATABASE_URL
    }
  }
});

async function main() {
  const email = process.env.SEED_USER_EMAIL;
  const rawPassword = process.env.SEED_USER_PASSWORD;
  const fullName = process.env.SEED_USER_NAME;

  const passwordHash = await bcrypt.hash(rawPassword, 10);

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      fullName,
      passwordHash,
      isActive: true,
    },
    create: {
      email,
      fullName,
      passwordHash,
      role: 'USER',
      isActive: true,
      storagePlan: 'PRO', // grant PRO tier or FREE tier
      subscriptionStatus: 'ACTIVE',
    },
  });

  console.log('SUCCESS: User upserted successfully:');
  console.log(JSON.stringify({ id: user.id, email: user.email, fullName: user.fullName, storagePlan: user.storagePlan }, null, 2));
}

main()
  .catch((e) => {
    console.error('ERROR upserting user:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
