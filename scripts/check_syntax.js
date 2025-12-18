const fs = require('fs');
const s = fs.readFileSync('index.js', 'utf8');
const lines = s.split(/\r?\n/);
let balance = 0; let maxBalance = 0; let maxLine = -1; let stack = [];
for (let i=0;i<lines.length;i++){
	const line = lines[i];
	for (let j=0;j<line.length;j++){
		const ch = line[j];
		if (ch==='{' ){ balance++; stack.push({line:i+1,ch:j+1}); }
		if (ch==='}' ){ balance--; stack.pop(); }
	}
	if (balance>maxBalance){ maxBalance=balance; maxLine = i+1; }
}
console.log('Final brace balance:', balance);
console.log('Peak open braces:', maxBalance, 'at line', maxLine);
console.log('--- context around peak ---');
const start = Math.max(1, maxLine-3); const end = Math.min(lines.length, maxLine+3);
for (let i=start;i<=end;i++){ console.log(i, lines[i-1]); }
if (stack.length>0){
	console.log('Unclosed braces stack (bottom->top):');
	stack.forEach(s => console.log('line',s.line,'char',s.ch));
}

