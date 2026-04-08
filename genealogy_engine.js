/**
 * 谱牒学世系推算引擎 (JavaScript 版)
 * 输入: Lite JSON 对象
 * 输出: 表格数据数组 + Markdown 字符串
 */

const GenealogyEngine = (function() {
    
    // 数字转中文
    function numToChinese(n) {
        const map = {1:"一",2:"二",3:"三",4:"四",5:"五",6:"六",7:"七",8:"八",9:"九",10:"十",11:"十一",12:"十二"};
        return map[n] || String(n);
    }
    
    // 解析世序数字（从"六世孙"提取6）
    function extractGenerationNum(relation) {
        const match = relation.match(/(\d+)(?:世孙|代孙)/);
        return match ? parseInt(match[0]) : null;
    }
    
    class GenealogyEngine {
        constructor(liteData) {
            this.data = liteData;
            this.persons = new Map();      // name -> person object
            this.benchmarkPerson = null;
            this.benchmarkGeneration = null;
        }
        
        load() {
            // 加载人物
            const personsList = this.data["人物"] || [];
            for (const p of personsList) {
                this.persons.set(p["名讳"], {
                    name: p["名讳"],
                    father: p["关系对象"] || null,
                    relation: p["关系词"] || "",
                    rawText: p["原文出处"] || "",
                    spouse: p["配偶"] || null,
                    birthYear: p["生卒年"] || null,
                    official: p["官职"] || null,
                    世序: null,
                    isDirect: true,
                    relationDisplay: "",
                    备注: ""
                });
            }
            
            // 加载枚举列表（用于后续补充关系）
            this.enums = this.data["枚举列表"] || [];
            
            // 加载断层声明
            this.gaps = this.data["断层声明"] || [];
        }
        
        determineBenchmark() {
            // 优先查找自称“某世孙”的人物
            for (let [name, person] of this.persons) {
                const genNum = extractGenerationNum(person.relation);
                if (genNum !== null) {
                    this.benchmarkPerson = name;
                    this.benchmarkGeneration = genNum;
                    return;
                }
            }
            
            // 否则找始祖
            for (let [name, person] of this.persons) {
                if (person.relation === "始祖") {
                    this.benchmarkPerson = name;
                    this.benchmarkGeneration = 1;
                    return;
                }
            }
            
            // 否则取第一个人
            const firstPerson = this.persons.keys().next().value;
            if (firstPerson) {
                this.benchmarkPerson = firstPerson;
                this.benchmarkGeneration = 1;
            }
        }
        
        propagateGeneration() {
            // 构建父子关系
            const childrenMap = new Map();
            for (let [name, person] of this.persons) {
                if (person.father) {
                    if (!childrenMap.has(person.father)) {
                        childrenMap.set(person.father, []);
                    }
                    childrenMap.get(person.father).push(name);
                }
            }
            
            // BFS 从基准人物开始
            const queue = [{name: this.benchmarkPerson, gen: this.benchmarkGeneration}];
            const visited = new Set();
            
            while (queue.length > 0) {
                const {name, gen} = queue.shift();
                if (visited.has(name)) continue;
                visited.add(name);
                
                const person = this.persons.get(name);
                if (person) {
                    person.世序 = gen;
                }
                
                // 向上：父亲
                if (person && person.father && !visited.has(person.father)) {
                    queue.push({name: person.father, gen: gen - 1});
                }
                
                // 向下：儿子
                const children = childrenMap.get(name) || [];
                for (const child of children) {
                    if (!visited.has(child)) {
                        queue.push({name: child, gen: gen + 1});
                    }
                }
            }
            
            // 旁支：通过父亲推算
            let changed = true;
            while (changed) {
                changed = false;
                for (let [name, person] of this.persons) {
                    if (person.世序 === null && person.father) {
                        const father = this.persons.get(person.father);
                        if (father && father.世序 !== null) {
                            person.世序 = father.世序 + 1;
                            changed = true;
                        }
                    }
                }
            }
        }
        
        insertGaps() {
            for (const gap of this.gaps) {
                const endPerson = this.persons.get(gap["终止人物"]);
                if (!endPerson || endPerson.世序 === null) continue;
                
                const endGen = endPerson.世序;
                const startGen = endGen - gap["跨越代数"];
                
                for (let missingGen = startGen + 1; missingGen < endGen; missingGen++) {
                    // 检查是否已存在该世序
                    let exists = false;
                    for (let [_, p] of this.persons) {
                        if (p.世序 === missingGen) {
                            exists = true;
                            break;
                        }
                    }
                    
                    if (!exists) {
                        const placeholder = {
                            name: "—",
                            father: null,
                            relation: `${numToChinese(missingGen)}世祖`,
                            rawText: "代际缺失",
                            spouse: null,
                            birthYear: null,
                            official: null,
                            世序: missingGen,
                            isDirect: true,
                            relationDisplay: "",
                            备注: "代际占位"
                        };
                        this.persons.set(`__gap_${missingGen}`, placeholder);
                    }
                }
            }
        }
        
        determineRelationDisplay() {
            for (let [name, person] of this.persons) {
                if (person.世序 === null) continue;
                
                if (person.relation === "始祖") {
                    person.relationDisplay = "始祖";
                } else if (person.relation === "子") {
                    person.relationDisplay = "子";
                } else if (person.relation.includes("孙")) {
                    person.relationDisplay = person.relation;
                } else if (person.relation.includes("祖")) {
                    person.relationDisplay = person.relation;
                } else {
                    if (person.世序 === 1) {
                        person.relationDisplay = "始祖";
                    } else if (person.father) {
                        person.relationDisplay = "子";
                    } else {
                        person.relationDisplay = "先祖（泛指）";
                    }
                }
            }
        }
        
        mergeDuplicates() {
            // 同人异称合并（按名讳）
            const unique = new Map();
            for (let [name, person] of this.persons) {
                if (name.startsWith("__gap")) continue;
                
                if (!unique.has(name)) {
                    unique.set(name, person);
                } else {
                    const existing = unique.get(name);
                    existing.rawText += " / " + person.rawText;
                    existing.备注 += "；同人异称合并";
                }
            }
            this.persons = unique;
        }
        
        sortOutput() {
            const personsList = Array.from(this.persons.values());
            
            personsList.sort((a, b) => {
                const genA = a.世序 !== null ? a.世序 : 9999;
                const genB = b.世序 !== null ? b.世序 : 9999;
                
                if (genA !== genB) return genA - genB;
                
                // 同世序优先级
                const getPriority = (p) => {
                    if (p.relationDisplay === "始祖") return 1;
                    if (p.relationDisplay.includes("子")) return 3;
                    if (p.relationDisplay.includes("孙")) return 4;
                    return 5;
                };
                
                return getPriority(a) - getPriority(b);
            });
            
            return personsList;
        }
        
        generateTableData() {
            this.load();
            this.determineBenchmark();
            this.propagateGeneration();
            this.insertGaps();
            this.mergeDuplicates();
            this.determineRelationDisplay();
            
            const sorted = this.sortOutput();
            const meta = this.data["meta"] || {};
            const docName = meta["文献名称"] || "—";
            
            const headers = ["世序", "关系标识", "名讳", "字号", "配偶", "生卒年/活跃年代", "官职/封赠", "信息来源", "出处定位", "备注"];
            const rows = [];
            
            for (const p of sorted) {
                rows.push([
                    p.世序 !== null ? String(p.世序) : "—",
                    p.relationDisplay || "—",
                    p.name,
                    "—",
                    p.spouse || "—",
                    p.birthYear || "—",
                    p.official || "—",
                    docName,
                    p.rawText || "—",
                    p.备注 || "—"
                ]);
            }
            
            return { headers, rows };
        }
        
        generateMarkdown() {
            const { headers, rows } = this.generateTableData();
            
            let md = "| " + headers.join(" | ") + " |\n";
            md += "|" + headers.map(() => "------").join("|") + "|\n";
            
            for (const row of rows) {
                md += "| " + row.join(" | ") + " |\n";
            }
            
            return md;
        }
        
        generateHTMLTable() {
            const { headers, rows } = this.generateTableData();
            
            let html = '<div style="overflow-x: auto;"><table style="min-width: 800px;">';
            html += '<thead><tr>' + headers.map(h => `<th>${h}</th>`).join('') + '</tr></thead>';
            html += '<tbody>';
            for (const row of rows) {
                html += '<tr>' + row.map(cell => `<td style="padding: 8px 6px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(cell)}</td>`).join('') + '</tr>';
            }
            html += '</tbody></table></div>';
            
            return html;
        }
    }
    
    function escapeHtml(str) {
        if (!str) return "";
        return str.replace(/[&<>]/g, function(m) {
            if (m === '&') return '&amp;';
            if (m === '<') return '&lt;';
            if (m === '>') return '&gt;';
            return m;
        });
    }
    
    return {
        generateTableData: function(liteJson) {
            const engine = new GenealogyEngine(liteJson);
            return engine.generateTableData();
        },
        generateMarkdown: function(liteJson) {
            const engine = new GenealogyEngine(liteJson);
            return engine.generateMarkdown();
        },
        generateHTMLTable: function(liteJson) {
            const engine = new GenealogyEngine(liteJson);
            return engine.generateHTMLTable();
        }
    };
})();

// 导出供浏览器使用
if (typeof module !== 'undefined' && module.exports) {
    module.exports = GenealogyEngine;
}