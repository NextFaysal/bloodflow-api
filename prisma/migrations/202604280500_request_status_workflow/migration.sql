-- AlterEnum: Add MATCHED and CONFIRMED to BloodRequestStatus
ALTER TYPE "BloodRequestStatus" ADD VALUE 'MATCHED';
ALTER TYPE "BloodRequestStatus" ADD VALUE 'CONFIRMED';
