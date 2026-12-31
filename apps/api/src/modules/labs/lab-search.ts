import type { EntityManager } from 'typeorm';
import { searchKey } from '../../domain';
import { LabCase } from './lab-case.entity';

export function labSearchText(c: LabCase, fileNo: string | null): string {
  return searchKey(
    [c.recordedName, fileNo, c.teeth, c.teethFdi.join(' '), c.implantBrand]
      .filter(Boolean)
      .join(' '),
  );
}

/** Include archived cases so a restore never revives an obsolete file number. */
export async function refreshLabSearch(
  manager: EntityManager,
  patientId: string,
  fileNo: string,
): Promise<void> {
  const cases = manager.getRepository(LabCase);
  const linked = await cases
    .createQueryBuilder('c')
    .withDeleted()
    .where('c."patientId" = :patientId', { patientId })
    .orderBy('c.id', 'ASC')
    .setLock('pessimistic_write')
    .getMany();
  for (const c of linked) {
    const searchText = labSearchText(c, fileNo);
    if (searchText !== c.searchText) await cases.update(c.id, { searchText });
  }
}
