#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2d13067c883ba556f9c5ab90990ed4930d1f85618c2feaa9cda62336ab0866e1/contract';
import endContract from '../../snapshots/2d13067c883ba556f9c5ab90990ed4930d1f85618c2feaa9cda62336ab0866e1/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/2d8161700a3fae7c13e31c9bbc7e6871c714f7c75c3e510eff4a4ffc5f99f39e/contract';
import startContract from '../../snapshots/2d8161700a3fae7c13e31c9bbc7e6871c714f7c75c3e510eff4a4ffc5f99f39e/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'erp_customer_receipts',
        column: col('ledgerReference', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_customer_receipts',
        index: 'erp_customer_receipts_customerId_ledgerReference_idx_35e2a8bd',
        columns: ['customerId', 'ledgerReference'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
