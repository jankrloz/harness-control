import type { QueryHandler } from "../../../../../../shared/application/index.js";
import type { InventorySnapshot } from "../../../../../../shared/domain/index.js";
import type { InventoryService } from "../../../services/inventory.service.js";
import type { ScanInventoryQuery } from "./scan-inventory.query.js";

export class ScanInventoryHandler implements QueryHandler<ScanInventoryQuery, InventorySnapshot> {
  constructor(private readonly inventoryService: InventoryService) {}

  execute(query: ScanInventoryQuery): Promise<InventorySnapshot> {
    return this.inventoryService.scan(query.harnesses, query.config, query.profiles);
  }
}
