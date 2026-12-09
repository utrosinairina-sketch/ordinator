// DOCX is an Open Packaging Conventions archive. Store the three XML parts uncompressed.
function zip(parts) {
  const encoder = new TextEncoder();
  const files = [], directory = [];
  let offset = 0, directorySize = 0;
  function header(size, signature) {
    const view = new DataView(new ArrayBuffer(size));
    view.setUint32(0, signature, true);
    return view;
  }
  for (const [path, xml] of Object.entries(parts)) {
    const name = encoder.encode(path), bytes = encoder.encode(xml);
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const local = header(30, 0x04034b50);
    local.setUint16(4, 20, true);
    local.setUint16(12, 33, true);
    local.setUint32(14, ~crc, true);
    local.setUint32(18, bytes.length, true);
    local.setUint32(22, bytes.length, true);
    local.setUint16(26, name.length, true);
    const central = header(46, 0x02014b50);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6);
    central.setUint32(42, offset, true);
    files.push(local, name, bytes);
    directory.push(central, name);
    offset += 30 + name.length + bytes.length;
    directorySize += 46 + name.length;
  }
  const end = header(22, 0x06054b50);
  end.setUint16(8, files.length / 3, true);
  end.setUint16(10, files.length / 3, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files,...directory,end]);
}

function paragraph(value, size=15, bold=false) {
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','</w:t><w:br/><w:t xml:space="preserve">');
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>${bold?'<w:b/>':''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function table(rows) {
  const widths=[700,600,860,580,630,610,870,960,2500,2490];
  const borders=['top','left','bottom','right','insideH','insideV'].map(edge=>
    `<w:${edge} w:val="single" w:sz="4" w:color="637D82"/>`).join('');
  const grid=widths.map(width=>`<w:gridCol w:w="${width}"/>`).join('');
  const body=rows.map((row,index)=>{
    const cells=row.map((value,i)=>`<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${index?'':'<w:shd w:fill="E2EFF0"/>'}<w:vAlign w:val="center"/></w:tcPr>${paragraph(value,index?15:14,!index)}</w:tc>`).join('');
    return `<w:tr><w:trPr><w:trHeight w:val="385" w:hRule="atLeast"/></w:trPr>${cells}</w:tr>`;
  }).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="10800" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`;
}

export function weeklyWord(title, blocks) {
  const content=blocks.map(block=>paragraph(block.title,19,true)+table(block.rows)).join('');
  return zip({
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml':`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraph(title,23,true)}${content}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="510" w:bottom="510" w:left="510" w:right="510" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`
  });
}

export function wordFromSheet(sheet) {
  const blocks = Array.from(sheet.querySelectorAll('.print-patient'), section=>({
    title: Array.from(section.querySelector('.print-patient-title').children, el=>el.textContent).join('   '),
    rows: Array.from(section.querySelectorAll('tr'), row=>Array.from(row.cells, cell=>cell.textContent))
  }));
  return weeklyWord('Недельный лист наблюдения · '+sheet.querySelector('.print-week').textContent, blocks);
}
