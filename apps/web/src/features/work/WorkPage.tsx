import { ExperienceItem } from '../experiences/ExperienceItem'
import { workExperiences } from '../experiences/data'

export function WorkPage() {
  return (
    <div className="introduction">
      <div className="description experienceSections">
        {workExperiences.map((exp, i) => (
          <ExperienceItem key={i} exp={exp} />
        ))}
      </div>
    </div>
  )
}
