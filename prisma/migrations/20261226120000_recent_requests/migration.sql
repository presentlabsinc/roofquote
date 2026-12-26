-- AlterTable
ALTER TABLE "PricingSettings" ADD COLUMN     "recentRequests" TEXT[] DEFAULT ARRAY[]::TEXT[];

