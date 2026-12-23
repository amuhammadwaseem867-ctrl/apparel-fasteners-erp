#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/26a7c6100a16079e7f537bb005d83d103039f62d95ba42985b29393818e9f004/contract';
import startContract from '../../snapshots/26a7c6100a16079e7f537bb005d83d103039f62d95ba42985b29393818e9f004/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/2d8161700a3fae7c13e31c9bbc7e6871c714f7c75c3e510eff4a4ffc5f99f39e/contract';
import endContract from '../../snapshots/2d8161700a3fae7c13e31c9bbc7e6871c714f7c75c3e510eff4a4ffc5f99f39e/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'erp_stock_movements',
        column: col('unitCost', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'erp_stock_movements',
        constraint: 'erp_stock_movements_unit_cost_6e65d9cc',
        expression: '"unitCost" IS NULL OR "unitCost" >= 0',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
