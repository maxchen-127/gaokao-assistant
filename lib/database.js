/**
 * 数据库操作模块
 */
const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, '../data/gaokao.db');
let db = null;

/**
 * 获取数据库连接
 */
function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
  }
  return db;
}

/**
 * 查询高校列表
 */
function queryUniversities(options = {}) {
  const { keyword, province, limit = 50, offset = 0 } = options;
  const db = getDb();
  
  let sql = 'SELECT * FROM university WHERE 1=1';
  const params = [];
  
  if (keyword) {
    sql += ' AND (name LIKE ? OR code LIKE ?)';
    params.push(`%${keyword}%`, `%${keyword}%`);
  }
  
  sql += ' ORDER BY code LIMIT ? OFFSET ?';
  params.push(limit, offset);
  
  return db.prepare(sql).all(...params);
}

/**
 * 查询专业录取分数线
 */
function queryMajorScores(options = {}) {
  const db = getDb();
  const {
    minRank,
    maxRank,
    minScore,
    maxScore,
    universityCode,
    universityName,
    majorName,
    limit = 100,
    offset = 0
  } = options;
  
  let sql = `
    SELECT ms.*, u.level, u.type
    FROM major_score ms
    LEFT JOIN university u ON ms.university_code = u.code
    WHERE 1=1
  `;
  const params = [];
  
  if (minRank !== undefined && minRank !== null) {
    sql += ' AND ms.min_rank >= ?';
    params.push(minRank);
  }
  
  if (maxRank !== undefined && maxRank !== null) {
    sql += ' AND ms.min_rank <= ?';
    params.push(maxRank);
  }
  
  if (minScore !== undefined && minScore !== null) {
    sql += ' AND ms.min_score >= ?';
    params.push(minScore);
  }
  
  if (maxScore !== undefined && maxScore !== null) {
    sql += ' AND ms.min_score <= ?';
    params.push(maxScore);
  }
  
  if (universityCode) {
    sql += ' AND ms.university_code = ?';
    params.push(universityCode);
  }
  
  if (universityName) {
    sql += ' AND ms.university_name LIKE ?';
    params.push(`%${universityName}%`);
  }
  
  if (majorName) {
    sql += ' AND ms.major_name LIKE ?';
    params.push(`%${majorName}%`);
  }
  
  sql += ' ORDER BY ms.min_rank ASC LIMIT ? OFFSET ?';
  params.push(limit, offset);
  
  return db.prepare(sql).all(...params);
}

/**
 * 查询专业信息
 */
function queryMajors(options = {}) {
  const db = getDb();
  const { keyword, category, hollandCode, employmentDifficulty, civilServantFit, limit = 100 } = options;
  
  let sql = 'SELECT * FROM major WHERE employment_difficulty IS NOT NULL';
  const params = [];
  
  if (keyword) {
    sql += ' AND name LIKE ?';
    params.push(`%${keyword}%`);
  }
  
  if (category) {
    sql += ' AND category = ?';
    params.push(category);
  }
  
  if (hollandCode) {
    sql += ' AND holland_code LIKE ?';
    params.push(`%${hollandCode}%`);
  }
  
  if (employmentDifficulty) {
    sql += ' AND employment_difficulty = ?';
    params.push(employmentDifficulty);
  }
  
  if (civilServantFit) {
    sql += ' AND civil_servant_fit = ?';
    params.push(civilServantFit);
  }
  
  sql += ' ORDER BY name LIMIT ?';
  params.push(limit);
  
  return db.prepare(sql).all(...params);
}

/**
 * 查询职业洞察
 */
function queryCareerInsight(majorName) {
  const db = getDb();
  const sql = 'SELECT * FROM career_insight WHERE major_name = ?';
  const result = db.prepare(sql).get(majorName);
  
  if (result) {
    // 解析JSON字段
    return {
      ...result,
      core_courses: result.core_courses ? JSON.parse(result.core_courses) : [],
      employment_direction: result.employment_direction ? JSON.parse(result.employment_direction) : [],
      pain_points: result.pain_points ? JSON.parse(result.pain_points) : []
    };
  }
  return null;
}

/**
 * 生成推荐志愿列表
 */
function generateRecommendations(params) {
  const db = getDb();
  const {
    score,
    rank,
    hollandCode,
    employmentPreference,  // 'work' | 'grad_school'
    civilServantPlan,      // true | false
    mathScore,             // 数学成绩等级: 'excellent' | 'good' | 'average' | 'poor'
    limit = 80
  } = params;
  
  // 构建基础查询
  let sql = `
    SELECT 
      ms.*,
      m.holland_code,
      m.employment_difficulty,
      m.civil_servant_fit,
      m.category as major_category,
      m.subject_requirement,
      u.level,
      u.type
    FROM major_score ms
    LEFT JOIN major m ON ms.major_name LIKE '%' || m.name || '%'
    LEFT JOIN university u ON ms.university_code = u.code
    WHERE 1=1
  `;
  const queryParams = [];
  
  // 位次范围（上下浮动）
  if (rank) {
    sql += ' AND ms.min_rank BETWEEN ? AND ?';
    queryParams.push(rank - 10000, rank + 10000);
  }
  
  // 执行查询
  let results = db.prepare(sql).all(...queryParams);
  
  // 后续过滤和排序
  results = results.map(r => ({
    universityCode: r.university_code,
    universityName: r.university_name,
    majorName: r.major_name,
    minScore: r.min_score,
    minRank: r.min_rank,
    planCount: r.plan_count,
    hollandCode: r.holland_code,
    employmentDifficulty: r.employment_difficulty,
    civilServantFit: r.civil_servant_fit,
    majorCategory: r.major_category,
    matchScore: 0
  }));
  
  // 计算匹配分数
  results = results.map(r => {
    let matchScore = 100;
    
    // 霍兰德匹配度
    if (hollandCode && r.hollandCode) {
      const commonCodes = hollandCode.split('').filter(c => r.hollandCode.includes(c));
      matchScore += commonCodes.length * 10;
    }
    
    // 就业偏好
    if (employmentPreference === 'work' && r.employmentDifficulty === '高') {
      matchScore -= 30;
    }
    
    // 考公计划
    if (civilServantPlan && r.civilServantFit === '低') {
      matchScore -= 25;
    }
    
    // 数学能力
    if (mathScore === 'poor' || mathScore === 'average') {
      const mathIntensiveMajors = ['计算机', '软件', '数学', '统计', '金融', '人工智能'];
      if (mathIntensiveMajors.some(m => r.majorName.includes(m))) {
        matchScore -= 20;
      }
    }
    
    return { ...r, matchScore };
  });
  
  // 按匹配分数排序
  results.sort((a, b) => b.matchScore - a.matchScore);
  
  return results.slice(0, limit);
}

/**
 * 保存测评码
 */
function saveAssessmentCode(code, hollandCode, hollandScores) {
  const db = getDb();
  const sql = `
    INSERT INTO assessment_code (code, holland_code, holland_scores, created_at, last_used_at)
    VALUES (?, ?, ?, datetime('now'), datetime('now'))
  `;
  try {
    db.prepare(sql).run(code, hollandCode, JSON.stringify(hollandScores));
    return true;
  } catch (e) {
    // 码已存在，更新使用次数
    const updateSql = `
      UPDATE assessment_code 
      SET used_count = used_count + 1, last_used_at = datetime('now')
      WHERE code = ?
    `;
    db.prepare(updateSql).run(code);
    return true;
  }
}

/**
 * 获取测评码信息
 */
function getAssessmentCode(code) {
  const db = getDb();
  const sql = 'SELECT * FROM assessment_code WHERE code = ?';
  const result = db.prepare(sql).get(code);
  
  if (result) {
    return {
      ...result,
      holland_scores: result.holland_scores ? JSON.parse(result.holland_scores) : {}
    };
  }
  return null;
}

module.exports = {
  getDb,
  queryUniversities,
  queryMajorScores,
  queryMajors,
  queryCareerInsight,
  generateRecommendations,
  saveAssessmentCode,
  getAssessmentCode
};
