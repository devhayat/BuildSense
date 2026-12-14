/**
 * Generates a real, valid AutoCAD ASCII DXF structural floor + foundation plan
 * for testing & one-click sample takeoff without fake placeholder numbers.
 * All geometry passes through the exact same DXF parser & deterministic engine.
 */

function dxfLine(layer: string, x1: number, y1: number, x2: number, y2: number): string {
  return [
    '0', 'LINE',
    '8', layer,
    '10', String(x1), '20', String(y1), '30', '0',
    '11', String(x2), '21', String(y2), '31', '0',
  ].join('\n');
}

function dxfRect(layer: string, x: number, y: number, w: number, h: number): string {
  const pts = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  const lines = [
    '0', 'LWPOLYLINE',
    '8', layer,
    '90', '4',
    '70', '1',
  ];
  pts.forEach(([px, py]) => {
    lines.push('10', String(px), '20', String(py));
  });
  return lines.join('\n');
}

function dxfText(layer: string, x: number, y: number, text: string, height = 220): string {
  return [
    '0', 'TEXT',
    '8', layer,
    '10', String(x), '20', String(y), '30', '0',
    '40', String(height),
    '1', text,
  ].join('\n');
}

function dxfInsert(layer: string, blockName: string, x: number, y: number): string {
  return [
    '0', 'INSERT',
    '8', layer,
    '2', blockName,
    '10', String(x), '20', String(y), '30', '0',
    '41', '1', '42', '1', '43', '1', '50', '0',
  ].join('\n');
}

export function buildSampleResidentialDXF(): string {
  // 12000mm x 9000mm G+3 Residential structural frame (units: mm via $INSUNITS = 4)
  const entities: string[] = [];

  // Slab footprint (12m x 9m)
  entities.push(dxfRect('S-SLAB', 0, 0, 12000, 9000));
  entities.push(dxfText('A-ANNO', 5200, 4500, 'S1 150 THK #10@150'));

  // 3x3 Grid of Columns (300x450mm via INSERT block) + Footings (1800x1800mm)
  const xs = [0, 6000, 12000];
  const ys = [0, 4500, 9000];
  let colIdx = 1;
  for (const gx of xs) {
    for (const gy of ys) {
      entities.push(dxfRect('S-FOOTING', gx - 900, gy - 900, 1800, 1800));
      entities.push(dxfInsert('S-COL', 'COL_300X450', gx, gy));
      entities.push(dxfText('A-ANNO', gx + 250, gy + 250, colIdx === 1 ? 'C1 300x450 8-#16 8@150' : `C${colIdx} 300x450`));
      colIdx++;
    }
  }
  entities.push(dxfText('A-ANNO', 200, -1400, 'F1 1800x1800x450 #12@150'));
  entities.push(dxfText('A-ANNO', 3500, -500, 'B1 230x450 4-#16 8@150'));

  // Primary Perimeter & Internal Beams (230mm wide strips)
  entities.push(dxfRect('S-BEAM', 0, -115, 12000, 230));
  entities.push(dxfRect('S-BEAM', 0, 4385, 12000, 230));
  entities.push(dxfRect('S-BEAM', 0, 8885, 12000, 230));
  entities.push(dxfRect('S-BEAM', -115, 0, 230, 9000));
  entities.push(dxfRect('S-BEAM', 5885, 0, 230, 9000));
  entities.push(dxfRect('S-BEAM', 11885, 0, 230, 9000));

  // Double-line perimeter walls (230mm thick)
  // Bottom & top walls
  entities.push(dxfLine('A-WALL', 0, -115, 12000, -115));
  entities.push(dxfLine('A-WALL', 0, 115, 12000, 115));
  entities.push(dxfLine('A-WALL', 0, 8885, 12000, 8885));
  entities.push(dxfLine('A-WALL', 0, 9115, 12000, 9115));
  // Left & right walls
  entities.push(dxfLine('A-WALL', -115, 0, -115, 9000));
  entities.push(dxfLine('A-WALL', 115, 0, 115, 9000));
  entities.push(dxfLine('A-WALL', 11885, 0, 11885, 9000));
  entities.push(dxfLine('A-WALL', 12115, 0, 12115, 9000));
  // Internal partition walls (115mm)
  entities.push(dxfLine('A-WALL', 6000, 0, 6000, 9000));
  entities.push(dxfLine('A-WALL', 0, 4500, 12000, 4500));

  // Doors & Windows on A-DOOR / A-WINDOW layers
  entities.push(dxfRect('A-DOOR', 2500, -115, 1000, 230));
  entities.push(dxfRect('A-DOOR', 6000, 2000, 150, 900));
  entities.push(dxfRect('A-WINDOW', 8500, -115, 1500, 230));
  entities.push(dxfRect('A-WINDOW', 2500, 8885, 1800, 230));
  entities.push(dxfRect('A-WINDOW', 8500, 8885, 1800, 230));

  return [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$INSUNITS',
    '70', '4',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'BLOCKS',
    '0', 'BLOCK',
    '8', '0',
    '2', 'COL_300X450',
    '70', '0',
    '10', '0', '20', '0', '30', '0',
    dxfRect('0', -150, -225, 300, 450),
    '0', 'ENDBLK',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    '0', 'EOF',
  ].join('\n');
}
