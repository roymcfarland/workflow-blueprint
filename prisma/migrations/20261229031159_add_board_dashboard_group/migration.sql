-- CreateEnum
CREATE TYPE "BoardGroup" AS ENUM ('PERSONAL', 'WORK');

-- AlterTable
ALTER TABLE "Board" ADD COLUMN     "dashboardGroup" "BoardGroup" NOT NULL DEFAULT 'PERSONAL';
