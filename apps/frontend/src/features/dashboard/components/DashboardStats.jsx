const DashboardStats = ({ stats = [] }) => {
  const availableStats = Array.isArray(stats)
    ? stats.filter(
        (stat) =>
          stat &&
          typeof stat.label === "string" &&
          stat.value !== undefined &&
          stat.value !== null,
      )
    : [];

  if (!availableStats.length) return null;

  return (
    <div className="vismedX_statsGrid">
      {availableStats.map((stat) => (
        <div className="vismedX_statCard" key={stat.id || stat.label}>
          <div className="vismedX_statRow">
            <div>
              <h4>{stat.label}</h4>
              <h2>
                {typeof stat.value === "number"
                  ? stat.value.toLocaleString()
                  : stat.value}
              </h2>
            </div>
          </div>
          {stat.description && (
            <span className="vismedX_growth">{stat.description}</span>
          )}
        </div>
      ))}
    </div>
  );
};

export default DashboardStats;
